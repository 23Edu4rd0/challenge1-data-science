//! Gera apresentações a partir de um PowerPoint modelo.
//!
//! No modelo escreva marcadores como `{{cliente}}`, `{{data}}`, `{{extensao_m}}`.
//! Os dados vêm de CSV ou JSON. Dois modos:
//! - um arquivo .pptx por linha de dados (padrão);
//! - `slide_repetido = N`: um único .pptx em que o slide N do modelo é
//!   duplicado para cada linha (ex.: um slide por poste / por trecho).

use anyhow::{Context, Result, bail};
use regex::Regex;
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::Path;

pub type Linha = BTreeMap<String, String>;

pub fn ler_dados(caminho: &Path) -> Result<Vec<Linha>> {
    let ext = caminho.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if ext == "json" {
        let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(caminho)?)?;
        let lista = match v {
            serde_json::Value::Array(a) => a,
            o => vec![o],
        };
        return lista
            .into_iter()
            .map(|o| {
                let o = o.as_object().context("cada item do JSON deve ser um objeto")?.clone();
                Ok(o.into_iter().map(|(k, v)| (k, v.as_str().map(String::from).unwrap_or_else(|| v.to_string()))).collect())
            })
            .collect();
    }
    let txt = std::fs::read_to_string(caminho)?;
    // Excel em PT-BR costuma salvar CSV com ';'
    let sep = if txt.lines().next().unwrap_or("").matches(';').count() > txt.lines().next().unwrap_or("").matches(',').count() { b';' } else { b',' };
    let mut rd = csv::ReaderBuilder::new().delimiter(sep).flexible(true).from_reader(txt.as_bytes());
    let cab: Vec<String> = rd.headers()?.iter().map(|h| h.trim().trim_start_matches('\u{feff}').to_string()).collect();
    let mut out = vec![];
    for r in rd.records() {
        let r = r?;
        out.push(cab.iter().cloned().zip(r.iter().map(|s| s.to_string())).collect());
    }
    Ok(out)
}

/// Lê todas as entradas do zip para memória.
fn abrir_zip(caminho: &Path) -> Result<Vec<(String, Vec<u8>)>> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(caminho).with_context(|| format!("abrindo {}", caminho.display()))?)?;
    let mut v = vec![];
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        let mut b = vec![];
        f.read_to_end(&mut b)?;
        v.push((f.name().to_string(), b));
    }
    Ok(v)
}

fn salvar_zip(caminho: &Path, arquivos: &[(String, Vec<u8>)]) -> Result<()> {
    let mut z = zip::ZipWriter::new(std::fs::File::create(caminho)?);
    for (n, b) in arquivos {
        // [Content_Types].xml precisa vir primeiro
        z.start_file(n, zip::write::SimpleFileOptions::default())?;
        z.write_all(b)?;
    }
    z.finish()?;
    Ok(())
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// Substitui {{chave}} no XML de um slide. O PowerPoint costuma quebrar o
/// texto em vários <a:r>; por isso juntamos os textos de cada parágrafo
/// quando há marcador partido.
pub fn substituir(xml: &str, dados: &Linha) -> String {
    let re_par = Regex::new(r"(?s)<a:p>.*?</a:p>|<a:p .*?</a:p>").unwrap();
    let re_t = Regex::new(r"(?s)(<a:t>|<a:t [^>]*>)(.*?)</a:t>").unwrap();
    let re_marc = Regex::new(r"\{\{\s*([^}]+?)\s*\}\}").unwrap();
    let troca = |texto: &str| {
        re_marc
            .replace_all(texto, |c: &regex::Captures| {
                let k = &c[1];
                dados
                    .get(k)
                    .or_else(|| dados.iter().find(|(a, _)| a.eq_ignore_ascii_case(k)).map(|(_, v)| v))
                    .map(|v| esc(v))
                    .unwrap_or_else(|| c[0].to_string())
            })
            .into_owned()
    };
    re_par
        .replace_all(xml, |p: &regex::Captures| {
            let par = &p[0];
            if !par.contains('{') {
                return par.to_string();
            }
            let textos: Vec<String> = re_t.captures_iter(par).map(|c| c[2].to_string()).collect();
            let junto: String = textos.concat();
            if !re_marc.is_match(&junto) {
                return par.to_string();
            }
            // Se cada run já contém marcadores completos, troca run a run (preserva formatação).
            if textos.iter().all(|t| t.matches("{{").count() == t.matches("}}").count()) {
                return re_t.replace_all(par, |c: &regex::Captures| format!("{}{}</a:t>", &c[1], troca(&c[2]))).into_owned();
            }
            // Senão, põe o texto todo no primeiro run e esvazia os demais.
            let mut primeiro = true;
            re_t.replace_all(par, |c: &regex::Captures| {
                if primeiro {
                    primeiro = false;
                    format!("{}{}</a:t>", &c[1], troca(&junto))
                } else {
                    format!("{}</a:t>", &c[1])
                }
            })
            .into_owned()
        })
        .into_owned()
}

fn eh_slide(n: &str) -> bool {
    n.starts_with("ppt/slides/slide") && n.ends_with(".xml")
}

/// Um .pptx com todos os marcadores trocados por `dados`.
pub fn gerar_um(modelo: &Path, dados: &Linha, saida: &Path) -> Result<()> {
    let mut arq = abrir_zip(modelo)?;
    for (n, b) in arq.iter_mut() {
        if eh_slide(n) || n.starts_with("ppt/notesSlides/") || n == "docProps/core.xml" {
            *b = substituir(&String::from_utf8_lossy(b), dados).into_bytes();
        }
    }
    salvar_zip(saida, &arq)
}

/// Um .pptx onde o slide `n` (1 = primeiro) é repetido para cada linha.
/// Os outros slides recebem os dados da primeira linha (útil p/ capa).
pub fn gerar_repetido(modelo: &Path, linhas: &[Linha], n: usize, saida: &Path) -> Result<()> {
    if linhas.is_empty() {
        bail!("sem dados");
    }
    let mut arq = abrir_zip(modelo)?;
    let get = |arq: &Vec<(String, Vec<u8>)>, nome: &str| arq.iter().find(|(a, _)| a == nome).map(|(_, b)| String::from_utf8_lossy(b).into_owned());

    // Descobre qual arquivo é o N-ésimo slide pela ordem do presentation.xml
    let pres = get(&arq, "ppt/presentation.xml").context("modelo sem ppt/presentation.xml")?;
    let rels = get(&arq, "ppt/_rels/presentation.xml.rels").context("modelo sem rels")?;
    let re_sld = Regex::new(r#"<p:sldId [^>]*?r:id="([^"]+)"[^>]*/>"#).unwrap();
    let ids: Vec<(String, String)> = re_sld.captures_iter(&pres).map(|c| (c[0].to_string(), c[1].to_string())).collect();
    let (tag_orig, rid) = ids.get(n - 1).with_context(|| format!("modelo tem só {} slides", ids.len()))?.clone();
    let re_rel = Regex::new(&format!(r#"<Relationship [^>]*Id="{}"[^>]*/>"#, regex::escape(&rid))).unwrap();
    let rel_tag = re_rel.find(&rels).context("relação do slide não encontrada")?.as_str().to_string();
    let alvo = Regex::new(r#"Target="([^"]+)""#).unwrap().captures(&rel_tag).unwrap()[1].to_string();
    let alvo = alvo.trim_start_matches("/ppt/").to_string();
    let arq_slide = format!("ppt/{alvo}");
    let base_xml = get(&arq, &arq_slide).context("xml do slide não encontrado")?;
    let rels_slide_nome = arq_slide.replace("slides/", "slides/_rels/") + ".rels";
    let rels_slide = get(&arq, &rels_slide_nome).unwrap_or_default();
    // Notas apontam para um slide específico; a cópia não leva as notas.
    let rels_copia = Regex::new(r#"<Relationship [^>]*notesSlide[^>]*/>"#).unwrap().replace_all(&rels_slide, "").into_owned();

    let mut prox_slide = arq.iter().filter(|(a, _)| eh_slide(a)).filter_map(|(a, _)| a[16..a.len() - 4].parse::<usize>().ok()).max().unwrap_or(0) + 1;
    let mut prox_id = Regex::new(r#"<p:sldId id="(\d+)""#).unwrap().captures_iter(&pres).filter_map(|c| c[1].parse::<u64>().ok()).max().unwrap_or(255) + 1;

    let mut tipos = get(&arq, "[Content_Types].xml").context("sem [Content_Types].xml")?;
    let mut novos_ids = String::new();
    let mut novas_rels = String::new();
    for (i, linha) in linhas.iter().enumerate() {
        let xml = substituir(&base_xml, linha);
        if i == 0 {
            arq.iter_mut().find(|(a, _)| *a == arq_slide).unwrap().1 = xml.into_bytes();
            continue;
        }
        let nome = format!("ppt/slides/slide{prox_slide}.xml");
        let novo_rid = format!("rIdPj{prox_slide}");
        arq.push((nome.clone(), xml.into_bytes()));
        if !rels_copia.is_empty() {
            arq.push((format!("ppt/slides/_rels/slide{prox_slide}.xml.rels"), rels_copia.clone().into_bytes()));
        }
        tipos = tipos.replace(
            "</Types>",
            &format!("<Override PartName=\"/{nome}\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slide+xml\"/></Types>"),
        );
        novas_rels += &format!(
            "<Relationship Id=\"{novo_rid}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide\" Target=\"slides/slide{prox_slide}.xml\"/>"
        );
        novos_ids += &format!("<p:sldId id=\"{prox_id}\" r:id=\"{novo_rid}\"/>");
        prox_slide += 1;
        prox_id += 1;
    }
    let pres = pres.replacen(&tag_orig, &format!("{tag_orig}{novos_ids}"), 1);
    let rels = rels.replace("</Relationships>", &format!("{novas_rels}</Relationships>"));
    for (a, b) in arq.iter_mut() {
        match a.as_str() {
            "ppt/presentation.xml" => *b = pres.clone().into_bytes(),
            "ppt/_rels/presentation.xml.rels" => *b = rels.clone().into_bytes(),
            "[Content_Types].xml" => *b = tipos.clone().into_bytes(),
            _ => {}
        }
    }
    // Demais slides (capa, encerramento) recebem a primeira linha.
    let originais: Vec<String> = arq.iter().map(|(a, _)| a.clone()).filter(|a| eh_slide(a) && *a != arq_slide).collect();
    let resumo = resumo_linhas(linhas);
    for (a, b) in arq.iter_mut() {
        if originais.contains(a) {
            *b = substituir(&String::from_utf8_lossy(b), &resumo).into_bytes();
        }
    }
    salvar_zip(saida, &arq)
}

/// Dados para slides fixos: 1ª linha + {{total_itens}}.
fn resumo_linhas(linhas: &[Linha]) -> Linha {
    let mut r = linhas[0].clone();
    r.insert("total_itens".into(), linhas.len().to_string());
    r
}

/// Nome de arquivo a partir de um padrão como "Relatorio_{{obra}}.pptx".
pub fn nome_arquivo(padrao: &str, dados: &Linha, i: usize) -> String {
    let re = Regex::new(r"\{\{\s*([^}]+?)\s*\}\}").unwrap();
    let s = re.replace_all(padrao, |c: &regex::Captures| dados.get(&c[1]).cloned().unwrap_or_default()).into_owned();
    let s: String = s.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '_' } else { c }).collect();
    if s.trim().is_empty() || s == ".pptx" { format!("apresentacao_{}.pptx", i + 1) } else { s }
}

#[cfg(test)]
mod testes {
    use super::*;
    #[test]
    fn marcador_partido() {
        let xml = "<a:p><a:r><a:t>Obra: {{ob</a:t></a:r><a:r><a:t>ra}} ok</a:t></a:r></a:p>";
        let d: Linha = [("obra".to_string(), "R&D".to_string())].into();
        let s = substituir(xml, &d);
        assert!(s.contains("Obra: R&amp;D ok"), "{s}");
    }
}

/// Marcadores {{...}} encontrados no modelo e número de slides.
pub fn marcadores(modelo: &Path) -> Result<(Vec<String>, usize)> {
    let arq = abrir_zip(modelo)?;
    let re_t = Regex::new(r"(?s)<a:t>(.*?)</a:t>|<a:t [^>]*>(.*?)</a:t>").unwrap();
    let re_p = Regex::new(r"(?s)<a:p>.*?</a:p>|<a:p .*?</a:p>").unwrap();
    let re_m = Regex::new(r"\{\{\s*([^}]+?)\s*\}\}").unwrap();
    let mut achados: Vec<String> = vec![];
    let mut slides = 0;
    for (n, b) in &arq {
        if !eh_slide(n) {
            continue;
        }
        slides += 1;
        let xml = String::from_utf8_lossy(b);
        for p in re_p.find_iter(&xml) {
            let txt: String = re_t.captures_iter(p.as_str()).map(|c| c.get(1).or(c.get(2)).unwrap().as_str().to_string()).collect();
            for m in re_m.captures_iter(&txt) {
                if !achados.contains(&m[1].to_string()) {
                    achados.push(m[1].to_string());
                }
            }
        }
    }
    Ok((achados, slides))
}
