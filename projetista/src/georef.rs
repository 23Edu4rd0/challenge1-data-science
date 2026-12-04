//! Georreferenciamento: descobre como as coordenadas do CAD viram lat/lon.
//!
//! O problema clássico ("o desenho caiu no oceano") vem de: zona UTM errada,
//! hemisfério errado (falta dos 10.000.000 m do falso norte), X/Y trocados,
//! desenho em milímetros ou desenho em coordenadas locais (0,0).
//! Com o endereço da obra testamos todas essas hipóteses e escolhemos a que
//! coloca o desenho mais perto do endereço. Se nenhuma servir, o desenho é
//! tratado como local e transladado para o endereço.

use crate::geo;
use anyhow::{Context, Result, bail};

#[derive(Debug, Clone)]
pub struct Transformacao {
    pub zona: u8,
    pub sul: bool,
    pub escala: f64,
    pub trocar_xy: bool,
    /// Translação aplicada (m) depois de escala/troca — usada em desenhos locais.
    pub deslocamento: (f64, f64),
    /// Coordenadas já em graus (x=lon, y=lat).
    pub geografico: bool,
    pub datum: geo::Datum,
    pub descricao: String,
}

impl Transformacao {
    /// Coordenada do CAD -> coordenada projetada em metros (UTM).
    pub fn para_metros(&self, p: (f64, f64)) -> (f64, f64) {
        let (x, y) = if self.trocar_xy { (p.1, p.0) } else { p };
        (x * self.escala + self.deslocamento.0, y * self.escala + self.deslocamento.1)
    }
    /// Coordenada do CAD -> (lat, lon).
    pub fn para_geo(&self, p: (f64, f64)) -> (f64, f64) {
        if self.geografico {
            return self.datum.para_sirgas(p.1, p.0);
        }
        let (e, n) = self.para_metros(p);
        geo::utm_datum_para_sirgas(e, n, self.zona, self.sul, self.datum)
    }
}

/// Busca lat/lon de um endereço no OpenStreetMap (Nominatim).
pub fn geocodificar(endereco: &str) -> Result<(f64, f64, String)> {
    let agente = ureq::AgentBuilder::new().try_proxy_from_env(true).build();
    let resp: serde_json::Value = agente
        .get("https://nominatim.openstreetmap.org/search")
        .set("User-Agent", "projetista-rs/0.1")
        .query("q", endereco)
        .query("format", "json")
        .query("limit", "1")
        .call()
        .context("falha ao consultar o geocodificador (sem internet? use --latlon)")?
        .into_json()?;
    let r = resp.get(0).context("endereço não encontrado; tente simplificar ou use --latlon")?;
    let lat: f64 = r["lat"].as_str().unwrap_or("").parse()?;
    let lon: f64 = r["lon"].as_str().unwrap_or("").parse()?;
    Ok((lat, lon, r["display_name"].as_str().unwrap_or("").to_string()))
}

pub fn parse_latlon(s: &str) -> Result<(f64, f64)> {
    let v: Vec<f64> = s.split([',', ';', ' ']).filter(|x| !x.is_empty()).map(|x| x.trim().parse()).collect::<Result<_, _>>()?;
    if v.len() != 2 {
        bail!("use o formato --latlon=\"-23.55,-46.63\"");
    }
    Ok((v[0], v[1]))
}

/// Ponto representativo do desenho (mediana: ignora entidades perdidas longe).
pub fn centro(pts: &[(f64, f64)]) -> (f64, f64) {
    let med = |mut v: Vec<f64>| {
        v.sort_by(|a, b| a.total_cmp(b));
        v[v.len() / 2]
    };
    (med(pts.iter().map(|p| p.0).collect()), med(pts.iter().map(|p| p.1).collect()))
}

pub struct Opcoes {
    pub zona: Option<u8>,
    pub sul: Option<bool>,
    pub referencia: Option<(f64, f64)>,
    pub tolerancia_km: f64,
    pub forcar_local: bool,
    pub datum: geo::Datum,
}

pub fn resolver(pts: &[(f64, f64)], op: &Opcoes) -> Result<Transformacao> {
    if pts.is_empty() {
        bail!("o desenho não tem entidades com coordenadas");
    }
    let c = centro(pts);
    let base = Transformacao {
        zona: 23,
        sul: true,
        escala: 1.0,
        trocar_xy: false,
        deslocamento: (0.0, 0.0),
        geografico: false,
        datum: op.datum,
        descricao: String::new(),
    };

    // Já está em graus?
    if c.0.abs() <= 180.0 && c.1.abs() <= 90.0 && !op.forcar_local {
        let bbox_pequeno = pts.iter().all(|p| p.0.abs() <= 180.0 && p.1.abs() <= 90.0);
        let perto = op.referencia.map(|(la, lo)| geo::distancia(c.1, c.0, la, lo) < op.tolerancia_km * 1000.0);
        if bbox_pequeno && perto.unwrap_or(true) && (c.0 != 0.0 || c.1 != 0.0) {
            return Ok(Transformacao { geografico: true, descricao: "coordenadas já em graus (lon/lat)".into(), ..base });
        }
    }

    let Some((rlat, rlon)) = op.referencia else {
        // Sem endereço: confiamos na zona informada.
        let zona = op.zona.context("informe --endereco, --latlon ou --zona para georreferenciar")?;
        let sul = op.sul.unwrap_or(true);
        return Ok(Transformacao { zona, sul, descricao: format!("UTM zona {zona}{} {} (informada)", if sul { "S" } else { "N" }, op.datum.nome()), ..base });
    };

    let zona_ref = geo::zona_de(rlon);
    let zonas: Vec<u8> = match op.zona {
        Some(z) => vec![z],
        None => [zona_ref as i32 - 1, zona_ref as i32, zona_ref as i32 + 1].iter().filter(|z| (1..=60).contains(*z)).map(|z| *z as u8).collect(),
    };
    let hemis: Vec<bool> = match op.sul {
        Some(s) => vec![s],
        None => vec![true, false],
    };

    let mut melhor: Option<(f64, Transformacao)> = None;
    if !op.forcar_local {
        for &zona in &zonas {
            for &sul in &hemis {
                for &escala in &[1.0, 0.001, 0.01] {
                    for &trocar_xy in &[false, true] {
                        let t = Transformacao { zona, sul, escala, trocar_xy, ..base.clone() };
                        let (la, lo) = t.para_geo(c);
                        if !la.is_finite() || !lo.is_finite() {
                            continue;
                        }
                        let d = geo::distancia(la, lo, rlat, rlon);
                        if melhor.as_ref().map(|m| d < m.0).unwrap_or(true) {
                            melhor = Some((d, t));
                        }
                    }
                }
            }
        }
    }
    if let Some((d, mut t)) = melhor {
        if d <= op.tolerancia_km * 1000.0 {
            let mut avisos = vec![];
            if t.zona != zona_ref {
                avisos.push(format!("zona {} (endereço fica na {zona_ref})", t.zona));
            }
            if t.escala != 1.0 {
                avisos.push(format!("escala {} (desenho não estava em metros)", t.escala));
            }
            if t.trocar_xy {
                avisos.push("X e Y estavam trocados".into());
            }
            t.descricao = format!(
                "UTM zona {}{} {}, centro a {:.2} km do endereço{}",
                t.zona,
                if t.sul { "S" } else { "N" },
                t.datum.nome(),
                d / 1000.0,
                if avisos.is_empty() { String::new() } else { format!(" — ajustes: {}", avisos.join(", ")) }
            );
            return Ok(t);
        }
    }

    // Desenho local: leva o centro do desenho até o endereço.
    let sul = rlat < 0.0;
    let (e, n) = geo::sirgas_para_utm_datum(rlat, rlon, zona_ref, sul, op.datum);
    Ok(Transformacao {
        zona: zona_ref,
        sul,
        deslocamento: (e - c.0, n - c.1),
        descricao: format!(
            "coordenadas locais/inválidas (nenhuma hipótese UTM ficou a menos de {} km) — desenho centralizado no endereço, sem rotação",
            op.tolerancia_km
        ),
        ..base
    })
}

#[cfg(test)]
mod testes {
    use super::*;
    fn op(r: (f64, f64)) -> Opcoes {
        Opcoes { zona: None, sul: None, referencia: Some(r), tolerancia_km: 30.0, forcar_local: false, datum: geo::Datum::Sirgas2000 }
    }
    #[test]
    fn corrige_hemisferio_e_zona() {
        let (lat, lon) = (-22.9068, -43.1729); // Rio, zona 23
        let (e, n) = geo::geo_para_utm(lat, lon, 23, true);
        // desenho sem falso norte (cairia no hemisfério norte/oceano)
        let pts = vec![(e, n - 10_000_000.0)];
        let t = resolver(&pts, &op((lat, lon))).unwrap();
        let (la, lo) = t.para_geo(pts[0]);
        assert!(geo::distancia(la, lo, lat, lon) < 50.0, "{}", t.descricao);
    }
    #[test]
    fn local_vai_para_endereco() {
        let t = resolver(&[(0.0, 0.0), (100.0, 50.0), (10.0, 10.0)], &op((-23.55, -46.63))).unwrap();
        let (la, lo) = t.para_geo((10.0, 10.0));
        assert!(geo::distancia(la, lo, -23.55, -46.63) < 1.0);
    }
    #[test]
    fn milimetros() {
        let (lat, lon) = (-15.79, -47.88);
        let (e, n) = geo::geo_para_utm(lat, lon, 23, true);
        let t = resolver(&[(e * 1000.0, n * 1000.0)], &op((lat, lon))).unwrap();
        assert_eq!(t.escala, 0.001);
    }
    #[test]
    fn desenho_sad69() {
        let (lat, lon) = (-23.55, -46.63);
        let (e, n) = geo::sirgas_para_utm_datum(lat, lon, 23, true, geo::Datum::Sad69);
        let mut o = op((lat, lon));
        o.datum = geo::Datum::Sad69;
        let t = resolver(&[(e, n)], &o).unwrap();
        let (la, lo) = t.para_geo((e, n));
        assert!(geo::distancia(la, lo, lat, lon) < 0.05);
    }
}
