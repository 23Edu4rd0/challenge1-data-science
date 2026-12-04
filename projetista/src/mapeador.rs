//! Mapeador de KMZ por regras: separa/colore placemarks conforme condições
//! sobre os campos (ExtendedData), nome, pasta e tabela (schema).
//!
//! Arquivo de regras (JSON):
//! ```json
//! { "regras": [
//!   { "nome": "Postes críticos", "cor": "#FF0000",
//!     "se": { "e": [ {"campo": "_tabela", "igual": "postes"},
//!                    {"ou": [ {"campo": "estado", "em": ["ruim","critico"]},
//!                             {"campo": "altura", "maior": 12} ]} ] } } ] }
//! ```
//! Operadores: igual, diferente, em, fora, contem, comeca, maior, menor,
//! vazio (true/false), regex. Combinadores: "e", "ou", "nao".

use crate::kml::{self, Marcador, esc};
use anyhow::{Context, Result, bail};
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Deserialize)]
pub struct Arquivo {
    pub regras: Vec<Regra>,
    /// Coloca quem não casou com nenhuma regra numa pasta "Outros".
    #[serde(default = "verdadeiro")]
    pub manter_resto: bool,
    /// Se true, cada placemark entra só na primeira regra que casar.
    #[serde(default)]
    pub primeira_regra: bool,
}
fn verdadeiro() -> bool {
    true
}

#[derive(Deserialize)]
pub struct Regra {
    pub nome: String,
    pub cor: Option<String>,
    /// Campo usado como rótulo do placemark na saída.
    pub rotulo: Option<String>,
    pub se: Value,
}

fn normal(s: &str) -> String {
    s.trim().to_lowercase()
}

fn como_texto(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn numero(s: &str) -> Option<f64> {
    s.trim().replace(',', ".").parse().ok()
}

/// Avalia uma condição. Comparação de texto ignora maiúsculas/espaços nas pontas.
pub fn avaliar(c: &Value, campos: &BTreeMap<String, String>) -> Result<bool> {
    let obj = c.as_object().context("condição deve ser um objeto JSON")?;
    if let Some(v) = obj.get("e") {
        for x in v.as_array().context("\"e\" espera lista")? {
            if !avaliar(x, campos)? {
                return Ok(false);
            }
        }
        return Ok(true);
    }
    if let Some(v) = obj.get("ou") {
        for x in v.as_array().context("\"ou\" espera lista")? {
            if avaliar(x, campos)? {
                return Ok(true);
            }
        }
        return Ok(false);
    }
    if let Some(v) = obj.get("nao") {
        return Ok(!avaliar(v, campos)?);
    }
    let campo = obj.get("campo").and_then(|v| v.as_str()).context("condição sem \"campo\"")?;
    // Busca o campo sem diferenciar maiúsculas
    let valor = campos
        .get(campo)
        .or_else(|| campos.iter().find(|(k, _)| normal(k) == normal(campo)).map(|(_, v)| v));
    let val = valor.map(|s| s.as_str()).unwrap_or("");
    for (op, alvo) in obj.iter().filter(|(k, _)| k.as_str() != "campo") {
        let ok = match op.as_str() {
            "igual" => normal(val) == normal(&como_texto(alvo)) || num_eq(val, alvo),
            "diferente" => !(normal(val) == normal(&como_texto(alvo)) || num_eq(val, alvo)),
            "em" | "fora" => {
                let lista = alvo.as_array().context("\"em\" espera lista")?;
                let dentro = lista.iter().any(|a| normal(val) == normal(&como_texto(a)) || num_eq(val, a));
                if op == "em" { dentro } else { !dentro }
            }
            "contem" => normal(val).contains(&normal(&como_texto(alvo))),
            "comeca" => normal(val).starts_with(&normal(&como_texto(alvo))),
            "maior" | "menor" | "maior_igual" | "menor_igual" => {
                let (Some(a), Some(b)) = (numero(val), alvo.as_f64().or_else(|| numero(&como_texto(alvo)))) else {
                    return Ok(false);
                };
                match op.as_str() {
                    "maior" => a > b,
                    "menor" => a < b,
                    "maior_igual" => a >= b,
                    _ => a <= b,
                }
            }
            "vazio" => (val.trim().is_empty()) == alvo.as_bool().unwrap_or(true),
            "regex" => regex::Regex::new(&como_texto(alvo))?.is_match(val),
            outro => bail!("operador desconhecido: {outro}"),
        };
        if !ok {
            return Ok(false);
        }
    }
    Ok(true)
}

fn num_eq(val: &str, alvo: &Value) -> bool {
    matches!((numero(val), alvo.as_f64()), (Some(a), Some(b)) if (a - b).abs() < 1e-9)
}

pub struct Resultado {
    pub kml: String,
    pub geojson: serde_json::Value,
    pub contagem: Vec<(String, usize)>,
}

pub fn mapear(nome_doc: &str, marcadores: &[Marcador], regras: &Arquivo) -> Result<Resultado> {
    let mut pastas: Vec<(String, String, Vec<String>)> = vec![]; // nome, estilo, placemarks
    let mut usados = vec![false; marcadores.len()];
    let mut estilos = String::new();
    let mut feicoes = vec![];
    let mut feicao = |m: &Marcador, cor: &str, regra: &str| {
        if let Some(g) = kml::geometria_geojson(&m.geometria) {
            let mut p = serde_json::to_value(&m.campos).unwrap_or_default();
            p["_cor"] = serde_json::json!(crate::ops::hex_de_kml(cor));
            p["_regra"] = serde_json::json!(regra);
            feicoes.push(serde_json::json!({"type":"Feature","geometry":g,"properties":p}));
        }
    };
    for (ri, r) in regras.regras.iter().enumerate() {
        let id = format!("r{ri}");
        let cor = kml::cor_kml(r.cor.as_deref().unwrap_or(&kml::cor_de(&r.nome)));
        estilos += &kml::estilo(&id, &cor);
        let mut itens = vec![];
        for (i, m) in marcadores.iter().enumerate() {
            if regras.primeira_regra && usados[i] {
                continue;
            }
            if avaliar(&r.se, &m.campos).with_context(|| format!("regra \"{}\"", r.nome))? {
                usados[i] = true;
                let rot = r.rotulo.as_ref().and_then(|c| m.campos.get(c)).unwrap_or(&m.nome);
                feicao(m, &cor, &r.nome);
                itens.push(placemark(rot, &id, m));
            }
        }
        pastas.push((r.nome.clone(), id, itens));
    }
    if regras.manter_resto {
        estilos += &kml::estilo("resto", "ff9e9e9e");
        let itens = marcadores
            .iter()
            .enumerate()
            .filter(|(i, _)| !usados[*i])
            .map(|(_, m)| {
                feicao(m, "ff9e9e9e", "Outros");
                placemark(&m.nome, "resto", m)
            })
            .collect();
        pastas.push(("Outros (sem regra)".into(), "resto".into(), itens));
    }
    let mut corpo = estilos;
    let mut contagem = vec![];
    for (nome, _, itens) in &pastas {
        contagem.push((nome.clone(), itens.len()));
        corpo += &format!("<Folder><name>{} ({})</name>\n{}</Folder>\n", esc(nome), itens.len(), itens.join(""));
    }
    Ok(Resultado {
        kml: kml::documento(nome_doc, &corpo),
        geojson: serde_json::json!({"type":"FeatureCollection","features":feicoes}),
        contagem,
    })
}

fn placemark(nome: &str, estilo: &str, m: &Marcador) -> String {
    let campos: BTreeMap<String, String> =
        m.campos.iter().filter(|(k, _)| !k.starts_with('_') || k.as_str() == "_tabela" || k.as_str() == "_pasta").map(|(k, v)| (k.clone(), v.clone())).collect();
    format!(
        "<Placemark><name>{}</name><styleUrl>#{estilo}</styleUrl>{}{}</Placemark>\n",
        esc(nome),
        kml::dados(&campos),
        m.geometria
    )
}

#[cfg(test)]
mod testes {
    use super::*;
    use serde_json::json;
    #[test]
    fn condicoes() {
        let c: BTreeMap<String, String> =
            [("_tabela", "postes"), ("Estado", "Ruim"), ("altura", "11,5")].iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
        let r = json!({"e":[{"campo":"_tabela","igual":"POSTES"},{"ou":[{"campo":"estado","em":["ruim","critico"]},{"campo":"altura","maior":12}]}]});
        assert!(avaliar(&r, &c).unwrap());
        assert!(!avaliar(&json!({"campo":"altura","maior":12}), &c).unwrap());
        assert!(avaliar(&json!({"nao":{"campo":"estado","igual":"bom"}}), &c).unwrap());
    }
}
