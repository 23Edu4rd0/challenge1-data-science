mod cad;
mod geo;
mod georef;
mod kml;
mod mapeador;
mod ops;
mod pptx;
mod ui;

use anyhow::{Context, Result, bail};
use clap::{Parser, Subcommand};
use geo::Datum;
use std::path::PathBuf;

#[derive(Parser)]
#[command(
    name = "projetista",
    version,
    about = "Ferramentas do projetista. Sem argumentos abre a interface gráfica no navegador."
)]
struct Cli {
    #[command(subcommand)]
    cmd: Option<Cmd>,
}

#[derive(Subcommand)]
enum Cmd {
    /// Abre a interface gráfica (padrão)
    Ui {
        #[arg(long, default_value_t = 7878)]
        porta: u16,
        /// Não abre o navegador automaticamente
        #[arg(long)]
        sem_navegador: bool,
    },
    /// Converte DWG/DXF em KMZ, com camadas, blocos e atributos como variáveis
    CadKmz {
        arquivo: PathBuf,
        /// Endereço da obra — usado para acertar zona/hemisfério/escala
        #[arg(long)]
        endereco: Option<String>,
        /// Coordenada de referência: "-23.55,-46.63"
        #[arg(long, allow_hyphen_values = true)]
        latlon: Option<String>,
        #[arg(long)]
        zona: Option<u8>,
        #[arg(long)]
        norte: bool,
        #[arg(long, conflicts_with = "norte")]
        sul: bool,
        /// Datum do desenho
        #[arg(long, value_enum, default_value_t = Datum::Sirgas2000)]
        datum: Datum,
        #[arg(long, default_value_t = 30.0)]
        tolerancia_km: f64,
        #[arg(long)]
        local: bool,
        #[arg(long, value_delimiter = ',')]
        camadas: Vec<String>,
        #[arg(long)]
        sem_textos: bool,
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
        #[arg(short, long)]
        dados: PathBuf,
        #[arg(short, long, default_value = "apresentacoes")]
        saida: PathBuf,
        #[arg(long)]
        slide_repetido: Option<usize>,
        #[arg(long, default_value = "apresentacao_{{_n}}.pptx")]
        nome: String,
    },
    /// Converte coordenadas e mostra a posição em SIRGAS 2000, SAD69 e Córrego Alegre
    Coord {
        /// "lat,lon" ou "E N zonaS"
        #[arg(allow_hyphen_values = true, num_args = 1..)]
        valor: Vec<String>,
        /// Datum da coordenada informada
        #[arg(long, value_enum, default_value_t = Datum::Sirgas2000)]
        datum: Datum,
    },
    /// Endereço → lat/lon + UTM
    Geocodificar { endereco: String },
    /// Quantitativo: extensão por camada, áreas e contagem de blocos (CSV)
    Quantitativo {
        arquivo: PathBuf,
        #[arg(long, default_value_t = 1.0)]
        escala: f64,
        #[arg(short, long)]
        saida: Option<PathBuf>,
    },
    /// Planilha CSV de pontos → KMZ
    CsvKmz {
        csv: PathBuf,
        #[arg(long, default_value = "lat,lon")]
        colunas: String,
        #[arg(long)]
        zona: Option<u8>,
        #[arg(long)]
        norte: bool,
        #[arg(long, value_enum, default_value_t = Datum::Sirgas2000)]
        datum: Datum,
        #[arg(long)]
        nome: Option<String>,
        #[arg(long)]
        agrupar: Option<String>,
        #[arg(short, long)]
        saida: Option<PathBuf>,
    },
}

fn main() {
    let cli = Cli::parse();
    let r = match cli.cmd {
        None => ui::iniciar(7878, true),
        Some(c) => executar(c),
    };
    if let Err(e) = r {
        eprintln!("erro: {e:#}");
        std::process::exit(1);
    }
}

fn executar(cmd: Cmd) -> Result<()> {
    match cmd {
        Cmd::Ui { porta, sem_navegador } => ui::iniciar(porta, !sem_navegador)?,
        Cmd::CadKmz { arquivo, endereco, latlon, zona, norte, sul, datum, tolerancia_km, local, camadas, sem_textos, saida } => {
            let op = ops::CadOpcoes {
                endereco,
                latlon: latlon.as_deref().map(georef::parse_latlon).transpose()?,
                zona,
                sul: if norte { Some(false) } else if sul { Some(true) } else { None },
                tolerancia_km,
                local,
                camadas,
                sem_textos,
                datum,
            };
            let nome = arquivo.file_stem().unwrap().to_string_lossy().to_string();
            let r = ops::cad_kmz(&arquivo, &nome, &op)?;
            for l in &r.log {
                eprintln!("{l}");
            }
            let saida = saida.unwrap_or_else(|| arquivo.with_extension("kmz"));
            kml::salvar(&saida, &r.kml)?;
            eprintln!("→ {}", saida.display());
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
        Cmd::Coord { mut valor, mut datum } => {
            // `--datum` digitado depois da coordenada chega junto com os valores
            if let Some(i) = valor.iter().position(|v| v == "--datum") {
                let d = valor.get(i + 1).context("informe o datum após --datum")?;
                datum = <Datum as clap::ValueEnum>::from_str(d, true).map_err(anyhow::Error::msg)?;
                valor.drain(i..=i + 1);
            }
            for r in ops::coord(&valor.join(" "), datum)? {
                println!("{:<15} lat {:>12}  lon {:>12}  UTM {}  EPSG {}", r["datum"], r["lat"], r["lon"], r["utm"], r["epsg"]);
            }
        }
        Cmd::Geocodificar { endereco } => {
            let (la, lo, nome) = georef::geocodificar(&endereco)?;
            println!("{nome}");
            for r in ops::coord(&format!("{la},{lo}"), Datum::Sirgas2000)? {
                println!("{:<15} lat {:>12}  lon {:>12}  UTM {}  EPSG {}", r["datum"], r["lat"], r["lon"], r["utm"], r["epsg"]);
            }
        }
        Cmd::Quantitativo { arquivo, escala, saida } => {
            let q = ops::quantitativo(&arquivo, escala)?;
            match saida {
                Some(s) => {
                    std::fs::write(&s, q.csv())?;
                    eprintln!("quantitativo → {}", s.display());
                }
                None => print!("{}", q.csv().trim_start_matches('\u{feff}')),
            }
        }
        Cmd::CsvKmz { csv, colunas, zona, norte, datum, nome, agrupar, saida } => {
            let linhas = pptx::ler_dados(&csv)?;
            let cols: Vec<&str> = colunas.split(',').map(|s| s.trim()).collect();
            if cols.len() != 2 {
                bail!("--colunas deve ter duas colunas, ex.: lat,lon");
            }
            let op = ops::CsvOpcoes { col_a: cols[0].into(), col_b: cols[1].into(), zona, sul: !norte, datum, nome, agrupar };
            let (kml_txt, _, log) = ops::csv_kmz(&linhas, &csv.file_stem().unwrap().to_string_lossy(), &op)?;
            let saida = saida.unwrap_or_else(|| csv.with_extension("kmz"));
            kml::salvar(&saida, &kml_txt)?;
            eprintln!("{} → {}", log.join("; "), saida.display());
        }
    }
    Ok(())
}
