mod cad;
mod geo;
mod georef;
mod kml;
mod mapeador;
mod pptx;

use anyhow::{Context, Result, bail};
use clap::{Parser, Subcommand};
use std::collections::BTreeMap;
use std::path::PathBuf;

#[derive(Parser)]
#[command(name = "projetista", version, about = "Ferramentas do dia a dia do projetista: CAD → KMZ, mapeamento de KMZ, apresentações e utilitários")]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Converte DWG/DXF em KMZ, com camadas, blocos e atributos como variáveis
    CadKmz {
        /// Arquivo .dwg ou .dxf
        arquivo: PathBuf,
        /// Endereço da obra (rua, número, cidade) — usado para acertar zona/hemisfério/escala
        #[arg(long)]
        endereco: Option<String>,
        /// Coordenada de referência em vez do endereço: "-23.55,-46.63"
        #[arg(long, allow_hyphen_values = true)]
        latlon: Option<String>,
        /// Força a zona UTM (ex.: 23)
        #[arg(long)]
        zona: Option<u8>,
        /// Força hemisfério norte (padrão: testa os dois)
        #[arg(long)]
        norte: bool,
        /// Força hemisfério sul
        #[arg(long, conflicts_with = "norte")]
        sul: bool,
        /// Distância máxima (km) aceita entre o desenho e o endereço
        #[arg(long, default_value_t = 30.0)]
        tolerancia_km: f64,
        /// Trata o desenho como coordenadas locais e centraliza no endereço
        #[arg(long)]
        local: bool,
        /// Exporta só estas camadas (separadas por vírgula)
        #[arg(long, value_delimiter = ',')]
        camadas: Vec<String>,
        /// Não exporta textos
        #[arg(long)]
        sem_textos: bool,
        /// Arquivo de saída (.kmz ou .kml)
        #[arg(short, long)]
        saida: Option<PathBuf>,
    },
    /// Separa e colore placemarks de um KMZ conforme regras (JSON)
    Mapear {
        kmz: PathBuf,
        #[arg(short, long)]
        regras: PathBuf,
        #[arg(short, long)]
        saida: Option<PathBuf>,
    },
    /// Gera apresentações a partir de um PowerPoint modelo com {{marcadores}}
    Apresentacao {
        #[arg(short, long)]
        modelo: PathBuf,
        /// CSV (vírgula ou ponto-e-vírgula) ou JSON
        #[arg(short, long)]
        dados: PathBuf,
        /// Pasta (um arquivo por linha) ou arquivo .pptx (com --slide-repetido)
        #[arg(short, long, default_value = "apresentacoes")]
        saida: PathBuf,
        /// Duplica o slide N do modelo para cada linha, num único arquivo
        #[arg(long)]
        slide_repetido: Option<usize>,
        /// Padrão do nome de arquivo, ex.: "Proposta_{{cliente}}.pptx"
        #[arg(long, default_value = "apresentacao_{{_n}}.pptx")]
        nome: String,
    },
    /// Converte coordenadas: "lat,lon" → UTM ou "E N zona[S|N]" → lat/lon
    Coord {
        /// Ex.: "-23.55,-46.63"  ou  "333400 7394600 23S"
        #[arg(allow_hyphen_values = true, num_args = 1..)]
        valor: Vec<String>,
    },
    /// Endereço → lat/lon + UTM
    Geocodificar { endereco: String },
    /// Quantitativo do desenho: extensão por camada, áreas e contagem de blocos (CSV)
    Quantitativo {
        arquivo: PathBuf,
        /// Fator para metros (ex.: 0.001 se o desenho está em mm)
        #[arg(long, default_value_t = 1.0)]
        escala: f64,
        #[arg(short, long)]
        saida: Option<PathBuf>,
    },
    /// Planilha CSV de pontos (lat/lon ou UTM) → KMZ com todas as colunas como variáveis
    CsvKmz {
        csv: PathBuf,
        /// Colunas: "lat,lon" ou "E,N" (UTM, exige --zona)
        #[arg(long, default_value = "lat,lon")]
        colunas: String,
        #[arg(long)]
        zona: Option<u8>,
        #[arg(long)]
        norte: bool,
        /// Coluna usada como nome do ponto
        #[arg(long)]
        nome: Option<String>,
        /// Coluna usada para agrupar em pastas/cores
        #[arg(long)]
        agrupar: Option<String>,
        #[arg(short, long)]
        saida: Option<PathBuf>,
    },
}

fn main() {
    if let Err(e) = executar(Cli::parse()) {
        eprintln!("erro: {e:#}");
        std::process::exit(1);
    }
}

fn referencia(endereco: &Option<String>, latlon: &Option<String>) -> Result<Option<(f64, f64)>> {
    if let Some(s) = latlon {
        return Ok(Some(georef::parse_latlon(s)?));
    }
    if let Some(e) = endereco {
        let (la, lo, nome) = georef::geocodificar(e)?;
        eprintln!("endereço: {nome} ({la:.6}, {lo:.6})");
        return Ok(Some((la, lo)));
    }
    Ok(None)
}

fn executar(cli: Cli) -> Result<()> {
    match cli.cmd {
        Cmd::CadKmz { arquivo, endereco, latlon, zona, norte, sul, tolerancia_km, local, camadas, sem_textos, saida } => {
            let mut ents = cad::abrir(&arquivo)?;
            if !camadas.is_empty() {
                ents.retain(|e| camadas.iter().any(|c| c.eq_ignore_ascii_case(&e.camada)));
            }
            if sem_textos {
                ents.retain(|e| e.tipo != cad::Tipo::Texto);
            }
            let todos: Vec<(f64, f64)> = ents.iter().flat_map(|e| e.pts.iter().copied()).collect();
            let op = georef::Opcoes {
                zona,
                sul: if norte { Some(false) } else if sul { Some(true) } else { None },
                referencia: referencia(&endereco, &latlon)?,
                tolerancia_km,
                forcar_local: local,
            };
            let t = georef::resolver(&todos, &op)?;
            eprintln!("georreferência: {}", t.descricao);
            let nome = arquivo.file_stem().unwrap().to_string_lossy().to_string();
            let kml = cad_para_kml(&nome, &ents, &t, &endereco);
            let saida = saida.unwrap_or_else(|| arquivo.with_extension("kmz"));
            kml::salvar(&saida, &kml)?;
            eprintln!("{} entidades → {}", ents.len(), saida.display());
        }
        Cmd::Mapear { kmz, regras, saida } => {
            let marc = kml::ler_marcadores(&kml::ler_texto(&kmz)?)?;
            let r: mapeador::Arquivo = serde_json::from_str(&std::fs::read_to_string(&regras)?).context("regras JSON inválidas")?;
            let nome = kmz.file_stem().unwrap().to_string_lossy().to_string();
            let res = mapeador::mapear(&nome, &marc, &r)?;
            let saida = saida.unwrap_or_else(|| kmz.with_file_name(format!("{nome}_mapeado.kmz")));
            kml::salvar(&saida, &res.kml)?;
            for (n, c) in res.contagem {
                println!("{c:>6}  {n}");
            }
            eprintln!("{} placemarks lidos → {}", marc.len(), saida.display());
        }
        Cmd::Apresentacao { modelo, dados, saida, slide_repetido, nome } => {
            let linhas = pptx::ler_dados(&dados)?;
            if linhas.is_empty() {
                bail!("arquivo de dados vazio");
            }
            if let Some(n) = slide_repetido {
                let saida = if saida.extension().is_some() { saida } else { saida.with_extension("pptx") };
                pptx::gerar_repetido(&modelo, &linhas, n, &saida)?;
                eprintln!("{} slides gerados → {}", linhas.len(), saida.display());
            } else {
                std::fs::create_dir_all(&saida)?;
                for (i, l) in linhas.iter().enumerate() {
                    let mut l = l.clone();
                    l.insert("_n".into(), (i + 1).to_string());
                    let arq = saida.join(pptx::nome_arquivo(&nome, &l, i));
                    pptx::gerar_um(&modelo, &l, &arq)?;
                    println!("{}", arq.display());
                }
            }
        }
        Cmd::Coord { valor } => {
            let v = valor.join(" ");
            let partes: Vec<&str> = v.split([' ', ',', ';']).filter(|s| !s.is_empty()).collect();
            if partes.len() == 2 {
                let (la, lo) = (partes[0].parse::<f64>()?, partes[1].parse::<f64>()?);
                imprimir_utm(la, lo);
            } else if partes.len() == 3 {
                let (e, n) = (partes[0].parse::<f64>()?, partes[1].parse::<f64>()?);
                let z = partes[2].to_uppercase();
                let sul = !z.ends_with('N');
                let zona: u8 = z.trim_end_matches(['S', 'N']).parse()?;
                let (la, lo) = geo::utm_para_geo(e, n, zona, sul);
                println!("lat {la:.7}  lon {lo:.7}");
                println!("Google Maps: https://maps.google.com/?q={la:.7},{lo:.7}");
            } else {
                bail!("use \"lat,lon\" ou \"E N zonaS\"");
            }
        }
        Cmd::Geocodificar { endereco } => {
            let (la, lo, nome) = georef::geocodificar(&endereco)?;
            println!("{nome}");
            imprimir_utm(la, lo);
        }
        Cmd::Quantitativo { arquivo, escala, saida } => {
            let ents = cad::abrir(&arquivo)?;
            let mut por_camada: BTreeMap<String, (usize, f64, f64)> = BTreeMap::new();
            let mut blocos: BTreeMap<(String, String), usize> = BTreeMap::new();
            for e in &ents {
                let pts: Vec<(f64, f64)> = e.pts.iter().map(|p| (p.0 * escala, p.1 * escala)).collect();
                let q = por_camada.entry(e.camada.clone()).or_default();
                q.0 += 1;
                match e.tipo {
                    cad::Tipo::Linha => q.1 += geo::comprimento(&pts),
                    cad::Tipo::Poligono => {
                        let mut fech = pts.clone();
                        fech.push(pts[0]);
                        q.1 += geo::comprimento(&fech);
                        q.2 += geo::area(&pts);
                    }
                    _ => {}
                }
                if let Some(b) = &e.bloco {
                    *blocos.entry((e.camada.clone(), b.clone())).or_default() += 1;
                }
            }
            let mut csv = String::from("tipo;camada;bloco;quantidade;extensao_m;area_m2\n");
            for (c, (n, l, a)) in &por_camada {
                csv += &format!("camada;{c};;{n};{};{}\n", br(*l), br(*a));
            }
            for ((c, b), n) in &blocos {
                csv += &format!("bloco;{c};{b};{n};;\n");
            }
            match saida {
                Some(s) => {
                    std::fs::write(&s, &csv)?;
                    eprintln!("quantitativo → {}", s.display());
                }
                None => print!("{csv}"),
            }
        }
        Cmd::CsvKmz { csv, colunas, zona, norte, nome, agrupar, saida } => {
            let linhas = pptx::ler_dados(&csv)?;
            let cols: Vec<&str> = colunas.split(',').map(|s| s.trim()).collect();
            if cols.len() != 2 {
                bail!("--colunas deve ter duas colunas, ex.: lat,lon");
            }
            let utm = zona.is_some();
            let mut grupos: BTreeMap<String, Vec<String>> = BTreeMap::new();
            let mut ignoradas = 0;
            for (i, l) in linhas.iter().enumerate() {
                let num = |c: &str| l.get(c).and_then(|v| v.trim().replace(',', ".").parse::<f64>().ok());
                let (Some(a), Some(b)) = (num(cols[0]), num(cols[1])) else {
                    ignoradas += 1;
                    continue;
                };
                let (la, lo) = if let Some(z) = zona { geo::utm_para_geo(a, b, z, !norte) } else { (a, b) };
                let g = agrupar.as_ref().and_then(|c| l.get(c)).cloned().unwrap_or_else(|| "Pontos".into());
                let n = nome.as_ref().and_then(|c| l.get(c)).cloned().unwrap_or_else(|| format!("{}", i + 1));
                grupos.entry(g.clone()).or_default().push(format!(
                    "<Placemark><name>{}</name><styleUrl>#{}</styleUrl>{}<Point><coordinates>{}</coordinates></Point></Placemark>\n",
                    kml::esc(&n),
                    id_estilo(&g),
                    kml::dados(l),
                    kml::coords(&[(la, lo)])
                ));
            }
            let _ = utm;
            let mut corpo = String::new();
            for g in grupos.keys() {
                corpo += &kml::estilo(&id_estilo(g), &kml::cor_de(g));
            }
            for (g, itens) in &grupos {
                corpo += &format!("<Folder><name>{} ({})</name>\n{}</Folder>\n", kml::esc(g), itens.len(), itens.concat());
            }
            let saida = saida.unwrap_or_else(|| csv.with_extension("kmz"));
            kml::salvar(&saida, &kml::documento(&csv.file_stem().unwrap().to_string_lossy(), &corpo))?;
            eprintln!("{} pontos → {} ({} linhas sem coordenada ignoradas)", linhas.len() - ignoradas, saida.display(), ignoradas);
        }
    }
    Ok(())
}

fn br(v: f64) -> String {
    format!("{v:.2}").replace('.', ",")
}

fn id_estilo(nome: &str) -> String {
    let s: String = nome.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
    format!("e_{s}")
}

fn imprimir_utm(la: f64, lo: f64) {
    let z = geo::zona_de(lo);
    let (e, n) = geo::geo_para_utm(la, lo, z, la < 0.0);
    println!("lat {la:.7}  lon {lo:.7}");
    println!("UTM zona {z}{}  E {e:.2}  N {n:.2}  (SIRGAS 2000 / EPSG:{})", if la < 0.0 { "S" } else { "N" }, if la < 0.0 { 31960 + z as u32 } else { 31954 + z as u32 });
}

fn cad_para_kml(nome: &str, ents: &[cad::Entidade], t: &georef::Transformacao, endereco: &Option<String>) -> String {
    let mut por_camada: BTreeMap<&str, Vec<String>> = BTreeMap::new();
    for e in ents {
        let geo_pts: Vec<(f64, f64)> = e.pts.iter().map(|p| t.para_geo(*p)).collect();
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
        let geom = match e.tipo {
            cad::Tipo::Linha => format!("<LineString><tessellate>1</tessellate><coordinates>{}</coordinates></LineString>", kml::coords(&geo_pts)),
            cad::Tipo::Poligono => {
                let mut f = geo_pts.clone();
                f.push(geo_pts[0]);
                format!("<Polygon><outerBoundaryIs><LinearRing><coordinates>{}</coordinates></LinearRing></outerBoundaryIs></Polygon>", kml::coords(&f))
            }
            _ => format!("<Point><coordinates>{}</coordinates></Point>", kml::coords(&geo_pts[..1])),
        };
        por_camada.entry(&e.camada).or_default().push(format!(
            "<Placemark><name>{}</name><styleUrl>#{}</styleUrl>{}{geom}</Placemark>\n",
            kml::esc(&nome_pm),
            id_estilo(&e.camada),
            kml::dados(&d)
        ));
    }
    let mut corpo = format!(
        "<description>{}</description>\n",
        kml::esc(&format!("Georreferência: {}{}", t.descricao, endereco.as_ref().map(|e| format!(" | Endereço: {e}")).unwrap_or_default()))
    );
    for c in por_camada.keys() {
        corpo += &kml::estilo(&id_estilo(c), &kml::cor_de(c));
    }
    for (c, itens) in &por_camada {
        corpo += &format!("<Folder><name>{} ({})</name>\n{}</Folder>\n", kml::esc(c), itens.len(), itens.concat());
    }
    kml::documento(nome, &corpo)
}
