"""Gera dashboard/dados.js a partir dos CSVs das lojas."""
import json, pandas as pd
from pathlib import Path
raiz = Path(__file__).resolve().parent.parent
out = {}
for i in range(1, 5):
    df = pd.read_csv(raiz / f"base-de-dados-challenge-1/loja_{i}.csv")
    df["mes"] = pd.to_datetime(df["Data da Compra"], dayfirst=True).dt.to_period("M").astype(str)
    prod = df["Produto"].value_counts()
    out[f"Loja {i}"] = {
        "faturamento": round(df["Preço"].sum(), 2),
        "vendas": int(len(df)),
        "ticket": round(df["Preço"].mean(), 2),
        "frete": round(df["Frete"].mean(), 2),
        "avaliacao": round(df["Avaliação da compra"].mean(), 3),
        "notas": {str(k): int(v) for k, v in df["Avaliação da compra"].value_counts().sort_index().items()},
        "categorias": {k: int(v) for k, v in df["Categoria do Produto"].value_counts().items()},
        "fat_categoria": {k: round(v, 2) for k, v in df.groupby("Categoria do Produto")["Preço"].sum().items()},
        "mensal": {k: round(v, 2) for k, v in df.groupby("mes")["Preço"].sum().sort_index().items()},
        "top": {k: int(v) for k, v in prod.head(5).items()},
        "bottom": {k: int(v) for k, v in prod.tail(5).sort_values().items()},
        "pagamento": {k: int(v) for k, v in df["Tipo de pagamento"].value_counts().items()},
        "estados": {k: int(v) for k, v in df["Local da compra"].value_counts().items()},
    }
(raiz / "dashboard/dados.js").write_text("window.DADOS = " + json.dumps(out, ensure_ascii=False) + ";\n")
print({k: (v["faturamento"], v["avaliacao"]) for k, v in out.items()})
