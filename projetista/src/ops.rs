//! Operações de alto nível usadas tanto pela linha de comando quanto pela interface.

use crate::geo::{self, Datum};
use crate::{cad, georef, kml, pptx};
use anyhow::{Result, bail};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::Path;

pub fn hex_de_kml(c: &str) -> String {
    format!("#{}{}{}", &c[6..8], &c[4..6], &c[2..4])
}

pub fn id_estilo(nome: &str) -> String {
    let s: String = nome.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
    format!("e_{s}")
}

#[derive(Default, Clone)]
pub struct CadOpcoes {
    pub endereco: Option<String>,
    pub latlon: Option<(f64, f64)>,
    pub zona: Option<u8>,
    pub sul: Option<bool>,
    pub tolerancia_km: f64,
    pub local: bool,
    pub camadas: Vec<String>,
    pub sem_textos: bool,
    pub datum: Datum,
}

pub struct CadResultado {
    pub kml: String,
    pub geojson: Value,
    pub log: Vec<String>,
    pub camadas: Vec<(String, usize)>,
}

pub fn cad_kmz(arquivo: &Path, nome: &str, op: &CadOpcoes) -> Result<CadResultado> {
    let mut log = vec![];
    let mut ents = cad::abrir(arquivo)?;
    log.push(format!("{} entidades lidas do desenho", ents.len()));
    if !op.camadas.is_empty() {
        ents.retain(|e| op.camadas.iter().any(|c| c.eq_ignore_ascii_case(&e.camada)));
    }
    if op.sem_textos {
        ents.retain(|e| e.tipo != cad::Tipo::Texto);
    }
    let referencia = match (&op.latlon, &op.endereco) {
        (Some(p), _) => Some(*p),
        (None, Some(e)) if !e.trim().is_empty() => {
            let (la, lo, nome) = georef::geocodificar(e)?;
            log.push(format!("Endereço encontrado: {nome} ({la:.6}, {lo:.6})"));
            Some((la, lo))
        }
        _ => None,
    };
    let todos: Vec<(f64, f64)> = ents.iter().flat_map(|e| e.pts.iter().copied()).collect();
    let t = georef::resolver(
        &todos,
        &georef::Opcoes {
            zona: op.zona,
            sul: op.sul,
            referencia,
            tolerancia_km: if op.tolerancia_km > 0.0 { op.tolerancia_km } else { 30.0 },
            forcar_local: op.local,
            datum: op.datum,
        },
    )?;
    log.push(format!("Georreferência: {}", t.descricao));
    if t.datum != Datum::Sirgas2000 {
        log.push(format!("Datum {} convertido para SIRGAS 2000 (parâmetros IBGE)", t.datum.nome()));
    }

    let mut por_camada: BTreeMap<&str, Vec<String>> = BTreeMap::new();
    let mut feicoes = vec![];
    for e in &ents {
        let gp: Vec<(f64, f64)> = e.pts.iter().map(|p| t.para_geo(*p)).collect();
        let m: Vec<(f64, f64)> = if t.geografico { vec![] } else { e.pts.iter().map(|p| t.para_metros(*p)).collect() };
        let mut d: BTreeMap<String, String> = BTreeMap::new();
        d.insert("camada".into(), e.camada.clone());
        d.insert("tipo_cad".into(), e.tipo_cad.clone());
        if let Some(b) = &e.bloco {
            d.insert("bloco".into(), b.clone());
        }
        if let Some(tx) = &e.texto {
            d.insert("texto".into(), tx.clone());
        }
        for (k, v) in &e.atributos {
            d.insert(k.clone(), v.clone());
        }
        if !m.is_empty() {
            match e.tipo {
                cad::Tipo::Linha => {
                    d.insert("extensao_m".into(), format!("{:.2}", geo::comprimento(&m)));
                }
                cad::Tipo::Poligono => {
                    d.insert("area_m2".into(), format!("{:.2}", geo::area(&m)));
                }
                _ => {
                    d.insert("utm_e".into(), format!("{:.2}", m[0].0));
                    d.insert("utm_n".into(), format!("{:.2}", m[0].1));
                }
            }
        }
        let nome_pm = e
            .texto
            .clone()
            .or_else(|| e.atributos.values().next().map(|v| format!("{} {}", e.bloco.clone().unwrap_or_default(), v)))
            .or_else(|| e.bloco.clone())
            .unwrap_or_default();
        let (geom, gj) = match e.tipo {
            cad::Tipo::Linha => (
                format!("<LineString><tessellate>1</tessellate><coordinates>{}</coordinates></LineString>", kml::coords(&gp)),
                json!({"type":"LineString","coordinates": gp.iter().map(|p| [p.1, p.0]).collect::<Vec<_>>()}),
            ),
            cad::Tipo::Poligono => {
                let mut f = gp.clone();
                f.push(gp[0]);
                (
                    format!("<Polygon><outerBoundaryIs><LinearRing><coordinates>{}</coordinates></LinearRing></outerBoundaryIs></Polygon>", kml::coords(&f)),
                    json!({"type":"Polygon","coordinates": [f.iter().map(|p| [p.1, p.0]).collect::<Vec<_>>()]}),
                )
            }
            _ => (
                format!("<Point><coordinates>{}</coordinates></Point>", kml::coords(&gp[..1])),
                json!({"type":"Point","coordinates":[gp[0].1, gp[0].0]}),
            ),
        };
        let mut props = serde_json::to_value(&d)?;
        props["_nome"] = json!(nome_pm);
        props["_cor"] = json!(hex_de_kml(&kml::cor_de(&e.camada)));
        feicoes.push(json!({"type":"Feature","geometry":gj,"properties":props}));
        por_camada.entry(&e.camada).or_default().push(format!(
            "<Placemark><name>{}</name><styleUrl>#{}</styleUrl>{}{geom}</Placemark>\n",
            kml::esc(&nome_pm),
            id_estilo(&e.camada),
            kml::dados(&d)
        ));
    }
    let mut corpo = format!(
        "<description>{}</description>\n",
        kml::esc(&format!(
            "Georreferência: {}{}",
            t.descricao,
            op.endereco.as_ref().map(|e| format!(" | Endereço: {e}")).unwrap_or_default()
        ))
    );
    for c in por_camada.keys() {
        corpo += &kml::estilo(&id_estilo(c), &kml::cor_de(c));
    }
    for (c, itens) in &por_camada {
        corpo += &format!("<Folder><name>{} ({})</name>\n{}</Folder>\n", kml::esc(c), itens.len(), itens.concat());
    }
    log.push(format!("{} objetos exportados em {} camadas", ents.len(), por_camada.len()));
    Ok(CadResultado {
        kml: kml::documento(nome, &corpo),
        geojson: json!({"type":"FeatureCollection","features":feicoes}),
        log,
        camadas: por_camada.iter().map(|(c, v)| (c.to_string(), v.len())).collect(),
    })
}

/// Lista as camadas de um desenho (para o usuário escolher na interface).
pub fn camadas(arquivo: &Path) -> Result<Vec<(String, usize)>> {
    let mut m: BTreeMap<String, usize> = BTreeMap::new();
    for e in cad::abrir(arquivo)? {
        *m.entry(e.camada).or_default() += 1;
    }
    Ok(m.into_iter().collect())
}

pub struct Quantitativo {
    pub linhas: Vec<[String; 6]>,
}

impl Quantitativo {
    pub fn csv(&self) -> String {
        let mut s = String::from("\u{feff}tipo;camada;bloco;quantidade;extensao_m;area_m2\n");
        for l in &self.linhas {
            s += &l.join(";");
            s.push('\n');
        }
        s
    }
}

fn br(v: f64) -> String {
    format!("{v:.2}").replace('.', ",")
}

pub fn quantitativo(arquivo: &Path, escala: f64) -> Result<Quantitativo> {
    let ents = cad::abrir(arquivo)?;
    let mut por_camada: BTreeMap<String, (usize, f64, f64)> = BTreeMap::new();
    let mut blocos: BTreeMap<(String, String), usize> = BTreeMap::new();
    for e in &ents {
        let pts: Vec<(f64, f64)> = e.pts.iter().map(|p| (p.0 * escala, p.1 * escala)).collect();
        let q = por_camada.entry(e.camada.clone()).or_default();
        q.0 += 1;
        match e.tipo {
            cad::Tipo::Linha => q.1 += geo::comprimento(&pts),
            cad::Tipo::Poligono => {
                let mut f = pts.clone();
                f.push(pts[0]);
                q.1 += geo::comprimento(&f);
                q.2 += geo::area(&pts);
            }
            _ => {}
        }
        if let Some(b) = &e.bloco {
            *blocos.entry((e.camada.clone(), b.clone())).or_default() += 1;
        }
    }
    let mut linhas = vec![];
    for (c, (n, l, a)) in por_camada {
        linhas.push(["camada".into(), c, String::new(), n.to_string(), br(l), br(a)]);
    }
    for ((c, b), n) in blocos {
        linhas.push(["bloco".into(), c, b, n.to_string(), String::new(), String::new()]);
    }
    Ok(Quantitativo { linhas })
}

pub struct CsvOpcoes {
    pub col_a: String,
    pub col_b: String,
    /// Se informado, as colunas são E,N em UTM.
    pub zona: Option<u8>,
    pub sul: bool,
    pub datum: Datum,
    pub nome: Option<String>,
    pub agrupar: Option<String>,
}

pub fn csv_kmz(linhas: &[pptx::Linha], titulo: &str, op: &CsvOpcoes) -> Result<(String, Value, Vec<String>)> {
    let mut grupos: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut feicoes = vec![];
    let mut ignoradas = 0;
    let pega = |l: &pptx::Linha, c: &str| l.get(c).or_else(|| l.iter().find(|(k, _)| k.eq_ignore_ascii_case(c)).map(|(_, v)| v)).cloned();
    for (i, l) in linhas.iter().enumerate() {
        let num = |c: &str| pega(l, c).and_then(|v| v.trim().replace(',', ".").parse::<f64>().ok());
        let (Some(a), Some(b)) = (num(&op.col_a), num(&op.col_b)) else {
            ignoradas += 1;
            continue;
        };
        let (la, lo) = match op.zona {
            Some(z) => geo::utm_datum_para_sirgas(a, b, z, op.sul, op.datum),
            None => op.datum.para_sirgas(a, b),
        };
        let g = op.agrupar.as_deref().and_then(|c| pega(l, c)).unwrap_or_else(|| "Pontos".into());
        let n = op.nome.as_deref().and_then(|c| pega(l, c)).unwrap_or_else(|| format!("{}", i + 1));
        let mut props = serde_json::to_value(l)?;
        props["_nome"] = json!(n);
        props["_cor"] = json!(hex_de_kml(&kml::cor_de(&g)));
        feicoes.push(json!({"type":"Feature","geometry":{"type":"Point","coordinates":[lo,la]},"properties":props}));
        grupos.entry(g.clone()).or_default().push(format!(
            "<Placemark><name>{}</name><styleUrl>#{}</styleUrl>{}<Point><coordinates>{}</coordinates></Point></Placemark>\n",
            kml::esc(&n),
            id_estilo(&g),
            kml::dados(l),
            kml::coords(&[(la, lo)])
        ));
    }
    if feicoes.is_empty() {
        bail!("nenhuma linha com coordenadas válidas nas colunas \"{}\" e \"{}\"", op.col_a, op.col_b);
    }
    let mut corpo = String::new();
    for g in grupos.keys() {
        corpo += &kml::estilo(&id_estilo(g), &kml::cor_de(g));
    }
    for (g, itens) in &grupos {
        corpo += &format!("<Folder><name>{} ({})</name>\n{}</Folder>\n", kml::esc(g), itens.len(), itens.concat());
    }
    let log = vec![format!("{} pontos em {} grupos; {} linhas sem coordenada ignoradas", feicoes.len(), grupos.len(), ignoradas)];
    Ok((kml::documento(titulo, &corpo), json!({"type":"FeatureCollection","features":feicoes}), log))
}

/// Converte uma coordenada e devolve a mesma posição nos três datums.
/// Entrada: "lat,lon" ou "E N zona[S|N]", no datum informado.
pub fn coord(texto: &str, datum: Datum) -> Result<Vec<BTreeMap<&'static str, String>>> {
    let partes: Vec<&str> = texto.split([' ', ',', ';', '\t']).filter(|s| !s.is_empty()).collect();
    let (lat, lon) = match partes.len() {
        2 => {
            let (a, b) = (partes[0].parse::<f64>()?, partes[1].parse::<f64>()?);
            datum.para_sirgas(a, b)
        }
        3 => {
            let (e, n) = (partes[0].parse::<f64>()?, partes[1].parse::<f64>()?);
            let z = partes[2].to_uppercase();
            let sul = !z.ends_with('N');
            let zona: u8 = z.trim_end_matches(['S', 'N']).parse()?;
            geo::utm_datum_para_sirgas(e, n, zona, sul, datum)
        }
        4 => {
            // "E N 23 S" (zona e hemisfério separados)
            return coord(&format!("{} {} {}{}", partes[0], partes[1], partes[2], partes[3]), datum);
        }
        _ => bail!("use \"lat, lon\" ou \"E N zona\" (ex.: 333400 7394600 23S)"),
    };
    let zona = geo::zona_de(lon);
    let sul = lat < 0.0;
    let mut out = vec![];
    for d in [Datum::Sirgas2000, Datum::Sad69, Datum::CorregoAlegre] {
        let (la, lo) = d.de_sirgas(lat, lon);
        let (e, n) = geo::sirgas_para_utm_datum(lat, lon, zona, sul, d);
        let mut r = BTreeMap::new();
        r.insert("datum", d.nome().to_string());
        r.insert("lat", format!("{la:.7}"));
        r.insert("lon", format!("{lo:.7}"));
        r.insert("utm", format!("{e:.2} E  {n:.2} N  zona {zona}{}", if sul { "S" } else { "N" }));
        r.insert("epsg", d.epsg_utm(zona, sul).map(|c| c.to_string()).unwrap_or("-".into()));
        out.push(r);
    }
    Ok(out)
}

/// Campos encontrados num KMZ com até 40 valores distintos de exemplo.
pub fn campos_kmz(m: &[kml::Marcador]) -> BTreeMap<String, Vec<String>> {
    let mut out: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for pm in m {
        for (k, v) in &pm.campos {
            if k == "_descricao" {
                continue;
            }
            let lista = out.entry(k.clone()).or_default();
            if lista.len() < 40 && !v.is_empty() && !lista.contains(v) {
                lista.push(v.clone());
            }
        }
    }
    for v in out.values_mut() {
        v.sort();
    }
    out
}
