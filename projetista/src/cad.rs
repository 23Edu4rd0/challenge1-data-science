//! Leitura de desenhos CAD.
//! DXF é lido diretamente. DWG (formato fechado) é convertido para DXF com um
//! conversor instalado na máquina: LibreDWG (`dwg2dxf`) ou ODA File Converter.

use anyhow::{Context, Result, anyhow, bail};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, PartialEq)]
pub enum Tipo {
    Ponto,
    Linha,
    Poligono,
    Texto,
    Bloco,
}

#[derive(Debug, Clone)]
pub struct Entidade {
    pub tipo: Tipo,
    pub tipo_cad: String,
    pub camada: String,
    pub pts: Vec<(f64, f64)>,
    pub texto: Option<String>,
    pub bloco: Option<String>,
    pub atributos: BTreeMap<String, String>,
}

impl Entidade {
    fn nova(tipo_cad: &str) -> Self {
        let tipo = match tipo_cad {
            "LINE" | "LWPOLYLINE" | "POLYLINE" | "ARC" | "SPLINE" => Tipo::Linha,
            "CIRCLE" => Tipo::Poligono,
            "TEXT" | "MTEXT" => Tipo::Texto,
            "INSERT" => Tipo::Bloco,
            _ => Tipo::Ponto,
        };
        Entidade {
            tipo,
            tipo_cad: tipo_cad.to_string(),
            camada: "0".into(),
            pts: vec![],
            texto: None,
            bloco: None,
            atributos: BTreeMap::new(),
        }
    }
}

const SUPORTADAS: &[&str] =
    &["POINT", "LINE", "LWPOLYLINE", "POLYLINE", "CIRCLE", "ARC", "TEXT", "MTEXT", "INSERT", "SPLINE"];

/// Abre .dxf ou .dwg e devolve as entidades da seção ENTITIES.
pub fn abrir(caminho: &Path) -> Result<Vec<Entidade>> {
    let ext = caminho.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let dxf = match ext.as_str() {
        "dxf" => caminho.to_path_buf(),
        "dwg" => dwg_para_dxf(caminho)?,
        _ => bail!("formato não suportado: {} (use .dwg ou .dxf)", caminho.display()),
    };
    let bytes = std::fs::read(&dxf).with_context(|| format!("lendo {}", dxf.display()))?;
    if bytes.starts_with(b"AutoCAD Binary DXF") {
        bail!("DXF binário não suportado; salve como DXF ASCII");
    }
    // DXFs antigos vêm em ANSI_1252; tratamos bytes não-UTF8 como Latin-1.
    let texto = match String::from_utf8(bytes) {
        Ok(s) => s,
        Err(e) => e.into_bytes().iter().map(|&b| b as char).collect(),
    };
    Ok(ler_dxf(&texto))
}

fn dwg_para_dxf(dwg: &Path) -> Result<PathBuf> {
    let tmp = std::env::temp_dir().join(format!("projetista-{}", std::process::id()));
    std::fs::create_dir_all(&tmp)?;
    let nome = dwg.file_stem().unwrap().to_string_lossy().to_string();
    let saida = tmp.join(format!("{nome}.dxf"));

    // 1) LibreDWG
    if let Ok(st) = Command::new("dwg2dxf").arg("-y").arg("-o").arg(&saida).arg(dwg).status() {
        if st.success() && saida.exists() {
            return Ok(saida);
        }
    }
    // 2) ODA File Converter: <pasta_in> <pasta_out> <versao> <tipo> <recursivo> <audit> [filtro]
    let oda = std::env::var("ODA_CONVERTER").unwrap_or_else(|_| "ODAFileConverter".into());
    let pasta = dwg.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let filtro = dwg.file_name().unwrap().to_string_lossy().to_string();
    if let Ok(st) = Command::new(&oda)
        .args([pasta.as_os_str(), tmp.as_os_str()])
        .args(["ACAD2013", "DXF", "0", "1", &filtro])
        .status()
    {
        if st.success() && saida.exists() {
            return Ok(saida);
        }
    }
    Err(anyhow!(
        "não consegui converter o DWG. Instale o LibreDWG (comando dwg2dxf) ou o ODA File Converter \
         (gratuito; defina ODA_CONVERTER com o caminho do executável), ou exporte DXF pelo CAD."
    ))
}

/// Parser DXF ASCII mínimo (pares código/valor).
pub fn ler_dxf(txt: &str) -> Vec<Entidade> {
    let linhas: Vec<&str> = txt.lines().map(|l| l.trim()).collect();
    let pares: Vec<(i32, &str)> = linhas
        .chunks(2)
        .filter(|c| c.len() == 2)
        .filter_map(|c| c[0].parse::<i32>().ok().map(|k| (k, c[1])))
        .collect();

    let mut ents: Vec<Entidade> = vec![];
    let mut em_entities = false;
    let mut atual: Option<Entidade> = None;
    // Estado auxiliar
    let mut pai_polyline: Option<Entidade> = None; // POLYLINE aguardando VERTEX/SEQEND
    let mut pai_insert: Option<Entidade> = None; // INSERT aguardando ATTRIB/SEQEND
    let mut attr_tag = String::new();
    let mut attr_val = String::new();
    let mut tipo_atual = String::new();
    let mut x_pend: Option<f64> = None;
    let mut circ = (0.0, 0.0, 0.0);
    let mut arco = (0.0, 360.0);
    let mut flag70 = 0i32;

    let fechar = |e: &mut Entidade, tipo: &str, circ: (f64, f64, f64), arco: (f64, f64), flag70: i32| {
        match tipo {
            "CIRCLE" => e.pts = circulo(circ.0, circ.1, circ.2, 0.0, 360.0, true),
            "ARC" => e.pts = circulo(circ.0, circ.1, circ.2, arco.0, arco.1, false),
            "LWPOLYLINE" | "POLYLINE" if flag70 & 1 == 1 && e.pts.len() > 2 => {
                e.tipo = Tipo::Poligono;
            }
            _ => {}
        }
    };

    let mut i = 0;
    while i < pares.len() {
        let (k, v) = pares[i];
        i += 1;
        if k == 0 {
            // Finaliza a entidade corrente
            if let Some(mut e) = atual.take() {
                match tipo_atual.as_str() {
                    "VERTEX" => {
                        if let Some(p) = pai_polyline.as_mut() {
                            p.pts.extend(e.pts);
                        }
                    }
                    "ATTRIB" => {
                        if let Some(p) = pai_insert.as_mut() {
                            p.atributos.insert(attr_tag.clone(), attr_val.clone());
                        }
                    }
                    "POLYLINE" => {
                        e.tipo = if flag70 & 1 == 1 { Tipo::Poligono } else { Tipo::Linha };
                        pai_polyline = Some(e);
                    }
                    "INSERT" if peek_attrib(&pares, i - 1) => pai_insert = Some(e),
                    t if SUPORTADAS.contains(&t) => {
                        fechar(&mut e, t, circ, arco, flag70);
                        ents.push(e);
                    }
                    _ => {}
                }
            }
            if v == "SEQEND" || (v != "VERTEX" && pai_polyline.is_some()) {
                if let Some(p) = pai_polyline.take() {
                    ents.push(p);
                }
            }
            if v == "SEQEND" || (v != "ATTRIB" && pai_insert.is_some()) {
                if let Some(p) = pai_insert.take() {
                    ents.push(p);
                }
            }
            match v {
                "SECTION" => {}
                "ENDSEC" => em_entities = false,
                _ if !em_entities => {}
                _ => {
                    tipo_atual = v.to_string();
                    atual = Some(Entidade::nova(v));
                    circ = (0.0, 0.0, 0.0);
                    arco = (0.0, 360.0);
                    flag70 = 0;
                    x_pend = None;
                    attr_tag.clear();
                    attr_val.clear();
                }
            }
            continue;
        }
        if k == 2 && v == "ENTITIES" {
            em_entities = true;
            continue;
        }
        let Some(e) = atual.as_mut() else { continue };
        let num = || v.parse::<f64>().unwrap_or(0.0);
        match (tipo_atual.as_str(), k) {
            (_, 8) => e.camada = v.to_string(),
            ("ATTRIB", 2) => attr_tag = v.to_string(),
            ("ATTRIB", 1) => attr_val = v.to_string(),
            ("INSERT", 2) => e.bloco = Some(v.to_string()),
            ("TEXT" | "MTEXT", 1) => {
                e.texto = Some(format!("{}{}", e.texto.take().unwrap_or_default(), limpar_mtext(v)))
            }
            ("MTEXT", 3) => e.texto = Some(format!("{}{}", e.texto.take().unwrap_or_default(), limpar_mtext(v))),
            ("CIRCLE" | "ARC", 10) => circ.0 = num(),
            ("CIRCLE" | "ARC", 20) => circ.1 = num(),
            ("CIRCLE" | "ARC", 40) => circ.2 = num(),
            ("ARC", 50) => arco.0 = num(),
            ("ARC", 51) => arco.1 = num(),
            (_, 70) => flag70 = v.parse().unwrap_or(0),
            (_, 10) | (_, 11) => x_pend = Some(num()),
            (t, 20) | (t, 21) if t != "LINE" || e.pts.len() < 2 => {
                if let Some(x) = x_pend.take() {
                    // SPLINE: usa só pontos de controle/ajuste (aproximação)
                    e.pts.push((x, num()));
                }
            }
            _ => {}
        }
    }
    ents.retain(|e| !e.pts.is_empty());
    ents
}

fn peek_attrib(pares: &[(i32, &str)], i: usize) -> bool {
    pares.get(i).map(|p| p.1 == "ATTRIB").unwrap_or(false)
}

fn circulo(cx: f64, cy: f64, r: f64, a0: f64, a1: f64, fechado: bool) -> Vec<(f64, f64)> {
    let mut a1 = a1;
    if a1 <= a0 {
        a1 += 360.0;
    }
    let n = 36;
    let mut v: Vec<(f64, f64)> = (0..=n)
        .map(|k| {
            let a = (a0 + (a1 - a0) * k as f64 / n as f64).to_radians();
            (cx + r * a.cos(), cy + r * a.sin())
        })
        .collect();
    if fechado {
        v.pop();
    }
    v
}

fn limpar_mtext(s: &str) -> String {
    let re = regex::Regex::new(r"\\[A-Za-z][^;\\]*;|\\P|[{}]").unwrap();
    re.replace_all(s, " ").trim().to_string()
}

#[cfg(test)]
mod testes {
    use super::*;
    #[test]
    fn le_entidades() {
        let dxf = "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nREDE\n10\n1\n20\n2\n11\n3\n21\n4\n\
0\nLWPOLYLINE\n8\nLOTE\n70\n1\n10\n0\n20\n0\n10\n10\n20\n0\n10\n10\n20\n10\n\
0\nINSERT\n8\nPOSTES\n2\nPOSTE\n10\n5\n20\n5\n66\n1\n0\nATTRIB\n2\nALTURA\n1\n11\n0\nSEQEND\n\
0\nTEXT\n8\nTX\n10\n1\n20\n1\n1\nRua A\n0\nENDSEC\n0\nEOF\n";
        let e = ler_dxf(dxf);
        assert_eq!(e.len(), 4);
        assert_eq!(e[0].pts, vec![(1.0, 2.0), (3.0, 4.0)]);
        assert_eq!(e[1].tipo, Tipo::Poligono);
        assert_eq!(e[2].atributos.get("ALTURA").unwrap(), "11");
        assert_eq!(e[3].texto.as_deref(), Some("Rua A"));
    }
}
