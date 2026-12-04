//! Interface gráfica: servidor local (só 127.0.0.1) + página web moderna.
//! O usuário dá dois cliques no programa e o navegador abre sozinho.

use crate::geo::Datum;
use crate::{georef, kml, mapeador, ops, pptx};
use anyhow::{Context, Result, bail};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

const PAGINA: &str = include_str!("ui/index.html");

pub fn iniciar(porta: u16, abrir: bool) -> Result<()> {
    // Se a porta estiver ocupada, tenta as próximas.
    let (srv, porta) = (porta..porta + 20)
        .find_map(|p| tiny_http::Server::http(("127.0.0.1", p)).ok().map(|s| (s, p)))
        .context("nenhuma porta livre para a interface")?;
    let url = format!("http://127.0.0.1:{porta}/");
    println!("Projetista aberto em {url}  (feche esta janela para encerrar)");
    if abrir {
        let _ = webbrowser::open(&url);
    }
    for mut req in srv.incoming_requests() {
        let rota = req.url().split('?').next().unwrap_or("").to_string();
        let resp = if rota == "/" || rota == "/index.html" {
            tiny_http::Response::from_string(PAGINA).with_header(cab("Content-Type", "text/html; charset=utf-8"))
        } else if rota.starts_with("/api/") {
            let mut corpo = String::new();
            let r = req
                .as_reader()
                .read_to_string(&mut corpo)
                .map_err(anyhow::Error::from)
                .and_then(|_| serde_json::from_str::<Value>(if corpo.is_empty() { "{}" } else { &corpo }).map_err(Into::into))
                .and_then(|v| api(&rota[5..], v));
            let (status, v) = match r {
                Ok(v) => (200, v),
                Err(e) => (400, json!({"erro": format!("{e:#}")})),
            };
            tiny_http::Response::from_string(v.to_string())
                .with_status_code(status)
                .with_header(cab("Content-Type", "application/json; charset=utf-8"))
        } else {
            tiny_http::Response::from_string("não encontrado").with_status_code(404)
        };
        let _ = req.respond(resp);
    }
    Ok(())
}

fn cab(k: &str, v: &str) -> tiny_http::Header {
    tiny_http::Header::from_bytes(k.as_bytes(), v.as_bytes()).unwrap()
}

#[derive(Deserialize)]
struct Arquivo {
    nome: String,
    b64: String,
}

static CONT: AtomicU64 = AtomicU64::new(0);

impl Arquivo {
    /// Grava numa pasta temporária (mantém o nome/extensão original).
    fn gravar(&self) -> Result<PathBuf> {
        let pasta = std::env::temp_dir().join(format!("projetista-ui-{}-{}", std::process::id(), CONT.fetch_add(1, Ordering::SeqCst)));
        std::fs::create_dir_all(&pasta)?;
        let nome: String = self.nome.chars().map(|c| if r#"\/:*?"<>|"#.contains(c) { '_' } else { c }).collect();
        let p = pasta.join(nome);
        std::fs::write(&p, B64.decode(&self.b64).context("arquivo corrompido no envio")?)?;
        Ok(p)
    }
    fn base(&self) -> String {
        std::path::Path::new(&self.nome).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or("saida".into())
    }
}

fn kmz_bytes(kml_txt: &str) -> Result<Vec<u8>> {
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
    z.start_file("doc.kml", zip::write::SimpleFileOptions::default())?;
    z.write_all(kml_txt.as_bytes())?;
    Ok(z.finish()?.into_inner())
}

fn download(nome: &str, bytes: &[u8]) -> Value {
    json!({"nome": nome, "b64": B64.encode(bytes)})
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(|x| x.as_str()).map(|x| x.trim().to_string()).filter(|x| !x.is_empty())
}

fn datum(v: &Value) -> Datum {
    serde_json::from_value(v.get("datum").cloned().unwrap_or(json!("sirgas2000"))).unwrap_or_default()
}

fn arquivo(v: &Value, k: &str) -> Result<Arquivo> {
    serde_json::from_value(v.get(k).cloned().with_context(|| format!("selecione o arquivo ({k})"))?).context("arquivo inválido")
}

fn api(rota: &str, v: Value) -> Result<Value> {
    match rota {
        "camadas" => {
            let a = arquivo(&v, "arquivo")?;
            let c = ops::camadas(&a.gravar()?)?;
            Ok(json!({"camadas": c}))
        }
        "cad-kmz" => {
            let a = arquivo(&v, "arquivo")?;
            let caminho = a.gravar()?;
            let hemis = s(&v, "hemisferio");
            let op = ops::CadOpcoes {
                endereco: s(&v, "endereco"),
                latlon: s(&v, "latlon").map(|x| georef::parse_latlon(&x)).transpose()?,
                zona: s(&v, "zona").map(|z| z.parse()).transpose().context("zona inválida")?,
                sul: match hemis.as_deref() {
                    Some("S") => Some(true),
                    Some("N") => Some(false),
                    _ => None,
                },
                tolerancia_km: v["tolerancia_km"].as_f64().unwrap_or(30.0),
                local: v["local"].as_bool().unwrap_or(false),
                camadas: serde_json::from_value(v["camadas"].clone()).unwrap_or_default(),
                sem_textos: v["sem_textos"].as_bool().unwrap_or(false),
                datum: datum(&v),
            };
            let r = ops::cad_kmz(&caminho, &a.base(), &op)?;
            Ok(json!({
                "log": r.log,
                "geojson": r.geojson,
                "camadas": r.camadas,
                "arquivo": download(&format!("{}.kmz", a.base()), &kmz_bytes(&r.kml)?),
            }))
        }
        "kmz-campos" => {
            let a = arquivo(&v, "arquivo")?;
            let m = kml::ler_marcadores(&kml::ler_texto(&a.gravar()?)?)?;
            Ok(json!({"total": m.len(), "campos": ops::campos_kmz(&m)}))
        }
        "mapear" => {
            let a = arquivo(&v, "arquivo")?;
            let m = kml::ler_marcadores(&kml::ler_texto(&a.gravar()?)?)?;
            let regras: mapeador::Arquivo = serde_json::from_value(v["regras"].clone()).context("regras inválidas")?;
            if regras.regras.is_empty() {
                bail!("crie pelo menos uma regra");
            }
            let r = mapeador::mapear(&a.base(), &m, &regras)?;
            Ok(json!({
                "contagem": r.contagem,
                "geojson": r.geojson,
                "arquivo": download(&format!("{}_mapeado.kmz", a.base()), &kmz_bytes(&r.kml)?),
            }))
        }
        "pptx-info" => {
            let a = arquivo(&v, "modelo")?;
            let (m, n) = pptx::marcadores(&a.gravar()?)?;
            Ok(json!({"marcadores": m, "slides": n}))
        }
        "dados-info" => {
            let a = arquivo(&v, "dados")?;
            let l = pptx::ler_dados(&a.gravar()?)?;
            let colunas: Vec<String> = l.first().map(|x| x.keys().cloned().collect()).unwrap_or_default();
            Ok(json!({"linhas": l.len(), "colunas": colunas, "amostra": l.iter().take(5).collect::<Vec<_>>()}))
        }
        "apresentacao" => {
            let modelo = arquivo(&v, "modelo")?.gravar()?;
            let dados = arquivo(&v, "dados")?;
            let linhas = pptx::ler_dados(&dados.gravar()?)?;
            if linhas.is_empty() {
                bail!("a planilha de dados está vazia");
            }
            let pasta = modelo.parent().unwrap().join("saida");
            std::fs::create_dir_all(&pasta)?;
            if let Some(n) = v["slide_repetido"].as_u64().filter(|n| *n > 0) {
                let saida = pasta.join("apresentacao.pptx");
                pptx::gerar_repetido(&modelo, &linhas, n as usize, &saida)?;
                return Ok(json!({
                    "log": [format!("{} slides gerados a partir do slide {n}", linhas.len())],
                    "arquivo": download(&format!("{}.pptx", dados.base()), &std::fs::read(saida)?)
                }));
            }
            let padrao = s(&v, "nome").unwrap_or("apresentacao_{{_n}}.pptx".into());
            let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
            let mut log = vec![];
            for (i, l) in linhas.iter().enumerate() {
                let mut l = l.clone();
                l.insert("_n".into(), (i + 1).to_string());
                let mut nome = pptx::nome_arquivo(&padrao, &l, i);
                if !nome.to_lowercase().ends_with(".pptx") {
                    nome += ".pptx";
                }
                let p = pasta.join(&nome);
                pptx::gerar_um(&modelo, &l, &p)?;
                z.start_file(&nome, zip::write::SimpleFileOptions::default())?;
                z.write_all(&std::fs::read(&p)?)?;
                log.push(nome);
            }
            let bytes = z.finish()?.into_inner();
            Ok(json!({"log": log, "arquivo": download("apresentacoes.zip", &bytes)}))
        }
        "coord" => Ok(json!({"linhas": ops::coord(&s(&v, "texto").unwrap_or_default(), datum(&v))?})),
        "geocodificar" => {
            let e = s(&v, "endereco").context("digite um endereço")?;
            let (la, lo, nome) = georef::geocodificar(&e)?;
            Ok(json!({"nome": nome, "lat": la, "lon": lo, "linhas": ops::coord(&format!("{la},{lo}"), Datum::Sirgas2000)?}))
        }
        "quantitativo" => {
            let a = arquivo(&v, "arquivo")?;
            let q = ops::quantitativo(&a.gravar()?, v["escala"].as_f64().unwrap_or(1.0))?;
            Ok(json!({"linhas": q.linhas, "arquivo": download(&format!("{}_quantitativo.csv", a.base()), q.csv().as_bytes())}))
        }
        "csv-kmz" => {
            let a = arquivo(&v, "arquivo")?;
            let linhas = pptx::ler_dados(&a.gravar()?)?;
            let op = ops::CsvOpcoes {
                col_a: s(&v, "col_a").context("escolha a coluna de latitude/E")?,
                col_b: s(&v, "col_b").context("escolha a coluna de longitude/N")?,
                zona: s(&v, "zona").map(|z| z.parse()).transpose().context("zona inválida")?,
                sul: s(&v, "hemisferio").as_deref() != Some("N"),
                datum: datum(&v),
                nome: s(&v, "nome"),
                agrupar: s(&v, "agrupar"),
            };
            let (k, g, log) = ops::csv_kmz(&linhas, &a.base(), &op)?;
            Ok(json!({"log": log, "geojson": g, "arquivo": download(&format!("{}.kmz", a.base()), &kmz_bytes(&k)?)}))
        }
        _ => bail!("rota desconhecida: {rota}"),
    }
}
