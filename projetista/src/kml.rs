//! Escrita e leitura de KML/KMZ.

use anyhow::{Context, Result};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::Path;

pub fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// Cor KML (aabbggrr) estável a partir de um nome.
pub fn cor_de(nome: &str) -> String {
    const PALETA: &[&str] = &[
        "ff0000ff", "ff00a5ff", "ff00ffff", "ff00ff00", "ffffff00", "ffff0000", "ffff00ff", "ff800080",
        "ff008080", "ff808000", "ff4080ff", "ff80ff80",
    ];
    let h = nome.bytes().fold(5381u32, |h, b| h.wrapping_mul(33) ^ b as u32);
    PALETA[h as usize % PALETA.len()].to_string()
}

/// Aceita "#RRGGBB", "RRGGBB" ou KML "aabbggrr".
pub fn cor_kml(c: &str) -> String {
    let c = c.trim_start_matches('#');
    if c.len() == 6 {
        format!("ff{}{}{}", &c[4..6], &c[2..4], &c[0..2]).to_lowercase()
    } else {
        c.to_lowercase()
    }
}

pub fn estilo(id: &str, cor: &str) -> String {
    format!(
        "<Style id=\"{}\"><IconStyle><color>{cor}</color><scale>0.9</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>\
<LineStyle><color>{cor}</color><width>2.5</width></LineStyle><PolyStyle><color>{}</color></PolyStyle><LabelStyle><scale>0.8</scale></LabelStyle></Style>\n",
        esc(id),
        format_args!("66{}", &cor[2..])
    )
}

pub fn dados(campos: &BTreeMap<String, String>) -> String {
    if campos.is_empty() {
        return String::new();
    }
    let mut s = String::from("<ExtendedData>");
    for (k, v) in campos {
        s += &format!("<Data name=\"{}\"><value>{}</value></Data>", esc(k), esc(v));
    }
    s + "</ExtendedData>"
}

pub fn coords(pts: &[(f64, f64)]) -> String {
    pts.iter().map(|(la, lo)| format!("{lo:.8},{la:.8},0")).collect::<Vec<_>>().join(" ")
}

pub fn documento(nome: &str, corpo: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<kml xmlns=\"http://www.opengis.net/kml/2.2\"><Document><name>{}</name>\n{corpo}</Document></kml>\n",
        esc(nome)
    )
}

pub fn salvar(caminho: &Path, kml: &str) -> Result<()> {
    if caminho.extension().map(|e| e.eq_ignore_ascii_case("kml")).unwrap_or(false) {
        std::fs::write(caminho, kml)?;
        return Ok(());
    }
    let f = std::fs::File::create(caminho).with_context(|| format!("criando {}", caminho.display()))?;
    let mut z = zip::ZipWriter::new(f);
    z.start_file("doc.kml", zip::write::SimpleFileOptions::default())?;
    z.write_all(kml.as_bytes())?;
    z.finish()?;
    Ok(())
}

pub fn ler_texto(caminho: &Path) -> Result<String> {
    let bytes = std::fs::read(caminho).with_context(|| format!("lendo {}", caminho.display()))?;
    if bytes.starts_with(b"PK") {
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes))?;
        let nome = (0..z.len())
            .filter_map(|i| z.by_index(i).ok().map(|f| f.name().to_string()))
            .find(|n| n.to_lowercase().ends_with(".kml"))
            .context("KMZ sem arquivo .kml dentro")?;
        let mut s = String::new();
        z.by_name(&nome)?.read_to_string(&mut s)?;
        Ok(s)
    } else {
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }
}

/// Placemark lido de um KML existente.
#[derive(Debug, Clone)]
pub struct Marcador {
    pub nome: String,
    pub campos: BTreeMap<String, String>,
    /// XML da geometria original, copiado como está.
    pub geometria: String,
}

pub fn ler_marcadores(kml: &str) -> Result<Vec<Marcador>> {
    let doc = roxmltree::Document::parse_with_options(kml, roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() })
        .context("KML inválido")?;
    let mut out = vec![];
    for pm in doc.descendants().filter(|n| n.has_tag_name("Placemark")) {
        let mut campos = BTreeMap::new();
        let filho_txt = |n: roxmltree::Node, tag: &str| {
            n.children().find(|c| c.has_tag_name(tag)).and_then(|c| c.text()).unwrap_or("").trim().to_string()
        };
        let nome = filho_txt(pm, "name");
        campos.insert("_nome".into(), nome.clone());
        let desc = filho_txt(pm, "description");
        if !desc.is_empty() {
            campos.insert("_descricao".into(), desc);
        }
        // Pastas ancestrais (a mais próxima)
        if let Some(f) = pm.ancestors().skip(1).find(|a| a.has_tag_name("Folder")) {
            campos.insert("_pasta".into(), filho_txt(f, "name"));
        }
        for d in pm.descendants() {
            if d.has_tag_name("Data") {
                let v = d.children().find(|c| c.has_tag_name("value")).and_then(|c| c.text()).unwrap_or("");
                campos.insert(d.attribute("name").unwrap_or("").to_string(), v.trim().to_string());
            } else if d.has_tag_name("SimpleData") {
                campos.insert(d.attribute("name").unwrap_or("").to_string(), d.text().unwrap_or("").trim().to_string());
            } else if d.has_tag_name("SchemaData") {
                let t = d.attribute("schemaUrl").unwrap_or("").trim_start_matches('#');
                campos.insert("_tabela".into(), t.to_string());
            }
        }
        let mut geometria = String::new();
        for g in pm.children().filter(|c| {
            ["Point", "LineString", "Polygon", "MultiGeometry", "LinearRing", "Model", "gx:Track"]
                .iter()
                .any(|t| c.tag_name().name() == *t)
        }) {
            geometria += &kml[g.range()];
        }
        if geometria.is_empty() {
            continue;
        }
        out.push(Marcador { nome, campos, geometria });
    }
    Ok(out)
}

/// Converte a geometria KML (Point/LineString/Polygon, também dentro de
/// MultiGeometry) em GeoJSON, para pré-visualização no mapa.
pub fn geometria_geojson(xml: &str) -> Option<serde_json::Value> {
    let re = regex::Regex::new(r"(?s)<(?:\w+:)?(Point|LineString|LinearRing)\b.*?<(?:\w+:)?coordinates>(.*?)</").unwrap();
    let mut geoms = vec![];
    for c in re.captures_iter(xml) {
        let pts: Vec<[f64; 2]> = c[2]
            .split_whitespace()
            .filter_map(|t| {
                let v: Vec<f64> = t.split(',').filter_map(|x| x.parse().ok()).collect();
                (v.len() >= 2).then(|| [v[0], v[1]])
            })
            .collect();
        if pts.is_empty() {
            continue;
        }
        geoms.push(match &c[1] {
            "Point" => serde_json::json!({"type":"Point","coordinates":pts[0]}),
            "LinearRing" => serde_json::json!({"type":"Polygon","coordinates":[pts]}),
            _ => serde_json::json!({"type":"LineString","coordinates":pts}),
        });
    }
    match geoms.len() {
        0 => None,
        1 => geoms.pop(),
        _ => Some(serde_json::json!({"type":"GeometryCollection","geometries":geoms})),
    }
}
