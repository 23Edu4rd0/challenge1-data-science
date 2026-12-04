//! Conversões UTM <-> geográficas, transformação de datum (SAD69 e
//! Córrego Alegre -> SIRGAS 2000, parâmetros oficiais do IBGE) e medições.
#![allow(non_snake_case)]

const K0: f64 = 0.9996;

/// Elipsoide de referência (semi-eixo maior, achatamento).
#[derive(Debug, Clone, Copy)]
pub struct Elipsoide {
    pub a: f64,
    pub f: f64,
}
pub const GRS80: Elipsoide = Elipsoide { a: 6_378_137.0, f: 1.0 / 298.257_222_101 };
/// Elipsoide de Referência 1967 (SAD69).
pub const GRS67: Elipsoide = Elipsoide { a: 6_378_160.0, f: 1.0 / 298.25 };
/// Hayford / Internacional 1924 (Córrego Alegre).
pub const HAYFORD: Elipsoide = Elipsoide { a: 6_378_388.0, f: 1.0 / 297.0 };

/// Datums horizontais usados no Brasil.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize, clap::ValueEnum, Default)]
#[serde(rename_all = "lowercase")]
pub enum Datum {
    /// SIRGAS 2000 (≈ WGS84) — padrão oficial
    #[default]
    Sirgas2000,
    /// SAD69 (parâmetros IBGE)
    Sad69,
    /// Córrego Alegre (parâmetros IBGE)
    CorregoAlegre,
}

impl Datum {
    pub fn elipsoide(self) -> Elipsoide {
        match self {
            Datum::Sirgas2000 => GRS80,
            Datum::Sad69 => GRS67,
            Datum::CorregoAlegre => HAYFORD,
        }
    }
    /// Translação geocêntrica (m) do datum para SIRGAS 2000 (R.PR IBGE 01/2005).
    fn delta(self) -> (f64, f64, f64) {
        match self {
            Datum::Sirgas2000 => (0.0, 0.0, 0.0),
            Datum::Sad69 => (-67.35, 3.88, -38.22),
            Datum::CorregoAlegre => (-205.57, 168.77, -4.12),
        }
    }
    pub fn nome(self) -> &'static str {
        match self {
            Datum::Sirgas2000 => "SIRGAS 2000",
            Datum::Sad69 => "SAD69",
            Datum::CorregoAlegre => "Córrego Alegre",
        }
    }
    /// Código EPSG da projeção UTM deste datum (hemisfério sul quando aplicável).
    pub fn epsg_utm(self, zona: u8, sul: bool) -> Option<u32> {
        let z = zona as u32;
        match (self, sul) {
            (Datum::Sirgas2000, true) if (17..=25).contains(&z) => Some(31960 + z),
            (Datum::Sirgas2000, false) if (17..=22).contains(&z) => Some(31954 + z),
            (Datum::Sad69, true) if (17..=25).contains(&z) => Some(29160 + z),
            (Datum::Sad69, false) if (18..=22).contains(&z) => Some(29100 + z),
            (Datum::CorregoAlegre, true) if (21..=25).contains(&z) => Some(22500 + z),
            _ => None,
        }
    }
    /// (lat, lon) neste datum -> (lat, lon) SIRGAS 2000.
    pub fn para_sirgas(self, lat: f64, lon: f64) -> (f64, f64) {
        if self == Datum::Sirgas2000 {
            return (lat, lon);
        }
        let (x, y, z) = geocentrico(lat, lon, self.elipsoide());
        let d = self.delta();
        geodesico(x + d.0, y + d.1, z + d.2, GRS80)
    }
    /// (lat, lon) SIRGAS 2000 -> (lat, lon) neste datum.
    pub fn de_sirgas(self, lat: f64, lon: f64) -> (f64, f64) {
        if self == Datum::Sirgas2000 {
            return (lat, lon);
        }
        let (x, y, z) = geocentrico(lat, lon, GRS80);
        let d = self.delta();
        geodesico(x - d.0, y - d.1, z - d.2, self.elipsoide())
    }
}

fn geocentrico(lat: f64, lon: f64, el: Elipsoide) -> (f64, f64, f64) {
    let e2 = el.f * (2.0 - el.f);
    let (p, l) = (lat.to_radians(), lon.to_radians());
    let n = el.a / (1.0 - e2 * p.sin().powi(2)).sqrt();
    (n * p.cos() * l.cos(), n * p.cos() * l.sin(), n * (1.0 - e2) * p.sin())
}

fn geodesico(x: f64, y: f64, z: f64, el: Elipsoide) -> (f64, f64) {
    let e2 = el.f * (2.0 - el.f);
    let p = (x * x + y * y).sqrt();
    let mut lat = (z / (p * (1.0 - e2))).atan();
    for _ in 0..10 {
        let n = el.a / (1.0 - e2 * lat.sin().powi(2)).sqrt();
        lat = ((z + e2 * n * lat.sin()) / p).atan();
    }
    (lat.to_degrees(), y.atan2(x).to_degrees())
}

/// UTM no datum indicado -> (lat, lon) SIRGAS 2000.
pub fn utm_datum_para_sirgas(e: f64, n: f64, zona: u8, sul: bool, datum: Datum) -> (f64, f64) {
    let (la, lo) = utm_para_geo_el(e, n, zona, sul, datum.elipsoide());
    datum.para_sirgas(la, lo)
}

/// (lat, lon) SIRGAS 2000 -> UTM no datum indicado.
pub fn sirgas_para_utm_datum(lat: f64, lon: f64, zona: u8, sul: bool, datum: Datum) -> (f64, f64) {
    let (la, lo) = datum.de_sirgas(lat, lon);
    geo_para_utm_el(la, lo, zona, sul, datum.elipsoide())
}

#[allow(dead_code)]
pub fn geo_para_utm(lat: f64, lon: f64, zona: u8, sul: bool) -> (f64, f64) {
    geo_para_utm_el(lat, lon, zona, sul, GRS80)
}

#[allow(dead_code)]
pub fn utm_para_geo(e: f64, n: f64, zona: u8, sul: bool) -> (f64, f64) {
    utm_para_geo_el(e, n, zona, sul, GRS80)
}

/// Zona UTM a partir da longitude.
pub fn zona_de(lon: f64) -> u8 {
    (((lon + 180.0) / 6.0).floor() as i32 + 1).clamp(1, 60) as u8
}

fn meridiano_central(zona: u8) -> f64 {
    (zona as f64 - 1.0) * 6.0 - 180.0 + 3.0
}

/// (lat, lon) graus -> (E, N) metros na zona indicada.
pub fn geo_para_utm_el(lat: f64, lon: f64, zona: u8, sul: bool, el: Elipsoide) -> (f64, f64) {
    let (A, e2) = (el.a, el.f * (2.0 - el.f));
    let ep2 = e2 / (1.0 - e2);
    let phi = lat.to_radians();
    let lam = (lon - meridiano_central(zona)).to_radians();
    let n = A / (1.0 - e2 * phi.sin().powi(2)).sqrt();
    let t = phi.tan().powi(2);
    let c = ep2 * phi.cos().powi(2);
    let a = phi.cos() * lam;
    let m = A
        * ((1.0 - e2 / 4.0 - 3.0 * e2 * e2 / 64.0 - 5.0 * e2.powi(3) / 256.0) * phi
            - (3.0 * e2 / 8.0 + 3.0 * e2 * e2 / 32.0 + 45.0 * e2.powi(3) / 1024.0) * (2.0 * phi).sin()
            + (15.0 * e2 * e2 / 256.0 + 45.0 * e2.powi(3) / 1024.0) * (4.0 * phi).sin()
            - (35.0 * e2.powi(3) / 3072.0) * (6.0 * phi).sin());
    let x = K0
        * n
        * (a + (1.0 - t + c) * a.powi(3) / 6.0
            + (5.0 - 18.0 * t + t * t + 72.0 * c - 58.0 * ep2) * a.powi(5) / 120.0)
        + 500_000.0;
    let mut y = K0
        * (m + n
            * phi.tan()
            * (a * a / 2.0
                + (5.0 - t + 9.0 * c + 4.0 * c * c) * a.powi(4) / 24.0
                + (61.0 - 58.0 * t + t * t + 600.0 * c - 330.0 * ep2) * a.powi(6) / 720.0));
    if sul {
        y += 10_000_000.0;
    }
    (x, y)
}

/// (E, N) metros -> (lat, lon) graus.
pub fn utm_para_geo_el(e: f64, n: f64, zona: u8, sul: bool, el: Elipsoide) -> (f64, f64) {
    let (A, e2) = (el.a, el.f * (2.0 - el.f));
    let ep2 = e2 / (1.0 - e2);
    let x = e - 500_000.0;
    let y = if sul { n - 10_000_000.0 } else { n };
    let m = y / K0;
    let mu = m / (A * (1.0 - e2 / 4.0 - 3.0 * e2 * e2 / 64.0 - 5.0 * e2.powi(3) / 256.0));
    let e1 = (1.0 - (1.0 - e2).sqrt()) / (1.0 + (1.0 - e2).sqrt());
    let phi1 = mu
        + (3.0 * e1 / 2.0 - 27.0 * e1.powi(3) / 32.0) * (2.0 * mu).sin()
        + (21.0 * e1 * e1 / 16.0 - 55.0 * e1.powi(4) / 32.0) * (4.0 * mu).sin()
        + (151.0 * e1.powi(3) / 96.0) * (6.0 * mu).sin()
        + (1097.0 * e1.powi(4) / 512.0) * (8.0 * mu).sin();
    let n1 = A / (1.0 - e2 * phi1.sin().powi(2)).sqrt();
    let t1 = phi1.tan().powi(2);
    let c1 = ep2 * phi1.cos().powi(2);
    let r1 = A * (1.0 - e2) / (1.0 - e2 * phi1.sin().powi(2)).powf(1.5);
    let d = x / (n1 * K0);
    let lat = phi1
        - (n1 * phi1.tan() / r1)
            * (d * d / 2.0
                - (5.0 + 3.0 * t1 + 10.0 * c1 - 4.0 * c1 * c1 - 9.0 * ep2) * d.powi(4) / 24.0
                + (61.0 + 90.0 * t1 + 298.0 * c1 + 45.0 * t1 * t1 - 252.0 * ep2 - 3.0 * c1 * c1)
                    * d.powi(6)
                    / 720.0);
    let lon = (d - (1.0 + 2.0 * t1 + c1) * d.powi(3) / 6.0
        + (5.0 - 2.0 * c1 + 28.0 * t1 - 3.0 * c1 * c1 + 8.0 * ep2 + 24.0 * t1 * t1) * d.powi(5) / 120.0)
        / phi1.cos();
    (lat.to_degrees(), meridiano_central(zona) + lon.to_degrees())
}

/// Distância em metros entre dois pontos geográficos (haversine).
pub fn distancia(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    let r = 6_371_008.8;
    let (p1, p2) = (lat1.to_radians(), lat2.to_radians());
    let dp = p2 - p1;
    let dl = (lon2 - lon1).to_radians();
    let h = (dp / 2.0).sin().powi(2) + p1.cos() * p2.cos() * (dl / 2.0).sin().powi(2);
    2.0 * r * h.sqrt().asin()
}

/// Comprimento de uma polilinha plana.
pub fn comprimento(pts: &[(f64, f64)]) -> f64 {
    pts.windows(2).map(|w| ((w[1].0 - w[0].0).powi(2) + (w[1].1 - w[0].1).powi(2)).sqrt()).sum()
}

/// Área (shoelace) de um polígono plano.
pub fn area(pts: &[(f64, f64)]) -> f64 {
    if pts.len() < 3 {
        return 0.0;
    }
    let mut s = 0.0;
    for i in 0..pts.len() {
        let (a, b) = (pts[i], pts[(i + 1) % pts.len()]);
        s += a.0 * b.1 - b.0 * a.1;
    }
    s.abs() / 2.0
}

#[cfg(test)]
mod testes {
    use super::*;
    #[test]
    fn ida_e_volta() {
        // Praça da Sé, São Paulo
        let (lat, lon) = (-23.5503, -46.6340);
        let z = zona_de(lon);
        assert_eq!(z, 23);
        let (e, n) = geo_para_utm(lat, lon, z, true);
        assert!((e - 333_400.0).abs() < 200.0, "E={e}");
        assert!((n - 7_394_600.0).abs() < 300.0, "N={n}");
        let (la, lo) = utm_para_geo(e, n, z, true);
        assert!((la - lat).abs() < 1e-6 && (lo - lon).abs() < 1e-6);
    }
    #[test]
    fn datums() {
        // SAD69 -> SIRGAS desloca ~ 60 m na região Sudeste; ida e volta deve fechar.
        let (lat, lon) = (-23.5503, -46.6340);
        for d in [Datum::Sad69, Datum::CorregoAlegre] {
            let (a, b) = d.para_sirgas(lat, lon);
            let dist = distancia(lat, lon, a, b);
            assert!(dist > 20.0 && dist < 120.0, "{d:?} {dist}");
            let (c, e) = d.de_sirgas(a, b);
            assert!((c - lat).abs() < 1e-8 && (e - lon).abs() < 1e-8);
            let (ee, nn) = sirgas_para_utm_datum(lat, lon, 23, true, d);
            let (x, y) = utm_datum_para_sirgas(ee, nn, 23, true, d);
            assert!(distancia(lat, lon, x, y) < 0.01);
        }
    }
}
