// Package demo gera dados de exemplo coerentes entre os módulos, para o sistema abrir já preenchido.
package demo

import (
	"fmt"
	"math"
	"math/rand/v2"
	"time"
)

type cidade struct {
	Nome, Regional, Concessionaria string
	Lat, Lon                       float64
	Peso                           int // tamanho relativo
}

var Cidades = []cidade{
	{"Divinópolis", "DIV", "CEMIG", -20.139, -44.884, 10}, {"Nova Serrana", "DIV", "CEMIG", -19.876, -44.984, 5},
	{"Pará de Minas", "DIV", "CEMIG", -19.860, -44.608, 5}, {"Itaúna", "DIV", "CEMIG", -20.075, -44.576, 5}, {"Cláudio", "DIV", "ENERGISA", -20.443, -44.767, 2},
	{"Lavras", "LAV", "CEMIG", -21.245, -44.999, 7}, {"Três Corações", "LAV", "CEMIG", -21.692, -45.253, 5},
	{"Perdões", "LAV", "CEMIG", -21.091, -45.091, 2}, {"Nepomuceno", "LAV", "ENERGISA", -21.236, -45.235, 2}, {"Ribeirão Vermelho", "LAV", "CEMIG", -21.188, -45.064, 1},
	{"Taubaté", "TAU", "EDP", -23.026, -45.556, 9}, {"Pindamonhangaba", "TAU", "EDP", -22.924, -45.462, 6},
	{"Tremembé", "TAU", "EDP", -22.958, -45.547, 3}, {"Caçapava", "TAU", "EDP", -23.100, -45.707, 4}, {"Campos do Jordão", "TAU", "ELEKTRO", -22.739, -45.591, 3},
	{"Unaí", "UNA", "CEMIG", -16.358, -46.906, 5}, {"Paracatu", "UNA", "CEMIG", -17.222, -46.875, 5},
	{"Buritis", "UNA", "CEMIG", -15.618, -46.423, 2}, {"Arinos", "UNA", "CEMIG", -15.917, -46.106, 1}, {"João Pinheiro", "UNA", "CEMIG", -17.743, -46.172, 2},
	{"Montes Claros", "MOC", "CEMIG", -16.735, -43.862, 10}, {"Bocaiúva", "MOC", "CEMIG", -17.108, -43.815, 3},
	{"Pirapora", "MOC", "CEMIG", -17.345, -44.942, 3}, {"Janaúba", "MOC", "CEMIG", -15.802, -43.309, 4}, {"Joaquim Felício", "MOC", "CEMIG", -17.758, -44.169, 1},
}

var regionais = []string{"DIV", "LAV", "TAU", "UNA", "MOC"}

var bairros = []string{"Centro", "Jardim América", "Santa Rita", "São José", "Vila Nova", "Bom Pastor", "Planalto", "Industrial", "Esplanada", "Boa Vista", "Santo Antônio", "Nossa Senhora das Graças", "Primavera", "Universitário", "Cidade Nova"}

type gerador struct {
	r     *rand.Rand
	hoje  time.Time // início do dia
	agora time.Time // momento da geração: nada acontece depois dele
}

func (g *gerador) cidade() cidade {
	total := 0
	for _, c := range Cidades {
		total += c.Peso
	}
	n := g.r.IntN(total)
	for _, c := range Cidades {
		if n -= c.Peso; n < 0 {
			return c
		}
	}
	return Cidades[0]
}

func pick[T any](g *gerador, xs ...T) T { return xs[g.r.IntN(len(xs))] }

// pesos: pickPeso(g, []string{"a","b"}, []int{3,1})
func pickPeso(g *gerador, xs []string, ps []int) string {
	t := 0
	for _, p := range ps {
		t += p
	}
	n := g.r.IntN(t)
	for i, p := range ps {
		if n -= p; n < 0 {
			return xs[i]
		}
	}
	return xs[0]
}

func d(t time.Time) string { return t.Format("2006-01-02") }

func arred(v float64, casas int) float64 {
	p := math.Pow(10, float64(casas))
	return math.Round(v*p) / p
}

// Gerar devolve registros por módulo. A semente fixa faz a demonstração ser sempre a mesma.
func Gerar(hoje time.Time) map[string][]map[string]any {
	// datas e horas saem no fuso do servidor (o mesmo que as pessoas usam na tela)
	local := hoje.Local()
	g := &gerador{r: rand.New(rand.NewPCG(42, 2026)), hoje: time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, time.UTC)}
	g.agora = time.Date(local.Year(), local.Month(), local.Day(), local.Hour(), local.Minute(), 0, 0, time.UTC)
	if g.agora.Sub(g.hoje) < 2*time.Hour { // logo depois da meia-noite: usa o fim da manhã anterior como referência
		g.agora = g.hoje.Add(-14 * time.Hour)
	}
	b2b := g.b2b()
	postes := g.postes()
	mods := map[string][]map[string]any{"b2b": b2b}
	mods["b2c"] = g.b2c()
	mods["estoque"] = g.estoque()
	mods["postes"] = postes
	mods["swap"] = g.swap()
	mods["financeiro"] = g.financeiro(b2b, postes)
	mods["clientes"] = g.clientes()
	mods["chamados"] = g.chamados()
	mods["os"] = g.os()
	mods["rede"] = g.rede()
	mods["metas"] = metas()
	imperfeicoes(mods)
	return mods
}

var empresas = []string{"Supermercados Bahamas", "Hospital São Lucas", "Prefeitura Municipal", "Cooperativa Agro Vale", "Colégio Objetivo", "Laticínios Serra Azul",
	"Faculdade Pitágoras", "Rede Drogasil", "Transportadora Rodomax", "Hotel Fazenda Recanto", "Clínica Vida", "Banco Sicoob", "Usina Santa Helena",
	"Mineração Vale Verde", "Construtora Horizonte", "Shopping Center Norte", "Unimed", "Cartório 1º Ofício", "Indústria Têxtil Leal", "Concessionária Fiat Minas",
	"Posto Rodovia BR", "Frigorífico Boi Gordo", "Câmara Municipal", "Escola Estadual", "Atacadão Mineiro", "Hospital Regional", "Instituto Federal", "Fórum da Comarca"}

func (g *gerador) b2b() []map[string]any {
	equipes := []string{"Implantação Norte", "Implantação Sul", "Projetos Especiais", "Rede Externa", "Wireless"}
	solicitantes := []string{"Ana Paula", "Bruno Lima", "Carla Mendes", "Diego Rocha", "Fernanda Alves", "Gustavo Reis"}
	var out []map[string]any
	for i := 0; i < 340; i++ {
		c := g.cidade()
		ab := g.hoje.AddDate(0, 0, -g.r.IntN(540))
		dur := 15 + g.r.IntN(60)
		prazo := ab.AddDate(0, 0, dur)
		rede := pickPeso(g, []string{"Fibra", "Wireless"}, []int{4, 1})
		servico := pickPeso(g, []string{"Link dedicado", "Banda larga empresarial", "Lan to Lan", "MPLS", "Fibra apagada", "Colocation"}, []int{8, 6, 2, 2, 1, 1})
		idade := int(g.hoje.Sub(ab).Hours() / 24)
		var status string
		switch {
		case g.r.Float64() < 0.05:
			status = "Cancelada"
		case idade > 90 || (idade > 30 && g.r.Float64() < 0.7):
			status = pickPeso(g, []string{"Concluída", "Atrasada"}, []int{12, 1})
		case prazo.Before(g.hoje):
			status = pickPeso(g, []string{"Atrasada", "Concluída", "Aguardando BP"}, []int{3, 4, 1})
		default:
			status = pickPeso(g, []string{"Não iniciada", "Em andamento", "Aguardando BP"}, []int{2, 5, 1})
		}
		var conclusao any
		if status == "Concluída" {
			fim := ab.AddDate(0, 0, int(float64(dur)*(0.6+g.r.Float64()*0.8)))
			if fim.After(g.hoje) {
				fim = g.hoje
			}
			conclusao = d(fim)
		}
		mens := map[string]float64{"Link dedicado": 1200, "Banda larga empresarial": 350, "Lan to Lan": 1800, "MPLS": 2500, "Fibra apagada": 4000, "Colocation": 1500}[servico]
		mens = arred(mens*(0.6+g.r.Float64()*1.4), -1)
		out = append(out, map[string]any{
			"codigo": fmt.Sprintf("B2B-%d-%04d", ab.Year(), 1000+i), "cliente": pick(g, empresas...) + " " + c.Nome,
			"cidade": c.Nome, "regional": c.Regional, "servico": servico, "rede": rede, "status": status,
			"prioridade": pickPeso(g, []string{"Baixa", "Média", "Alta", "Atividade Crítica"}, []int{3, 5, 3, 1}),
			"equipe":     pick(g, equipes...), "solicitante": pick(g, solicitantes...),
			"abertura": d(ab), "prazo": d(prazo), "conclusao": conclusao,
			"mensalidade": mens, "instalacao": arred(mens*float64(g.r.IntN(3)), 0),
			"aprovado": pickPeso(g, []string{"Sim", "Não"}, []int{5, 1}),
		})
	}
	return out
}

func (g *gerador) b2c() []map[string]any {
	ocupBase := map[string]float64{"MOC": 0.92, "DIV": 0.80, "TAU": 0.72, "LAV": 0.62, "UNA": 0.48}
	var out []map[string]any
	n := 0
	for _, c := range Cidades {
		for i := 0; i < c.Peso*7; i++ {
			n++
			portas := pickPeso(g, []string{"8", "16"}, []int{1, 3})
			p := 8
			if portas == "16" {
				p = 16
			}
			oc := ocupBase[c.Regional] + (g.r.Float64()-0.5)*0.5
			ocup := max(0, min(p, int(math.Round(float64(p)*oc))))
			ang, raio := g.r.Float64()*2*math.Pi, 0.004+g.r.Float64()*0.03
			out = append(out, map[string]any{
				"cto": fmt.Sprintf("CTO-%s-%04d", c.Regional, n), "cidade": c.Nome, "bairro": pick(g, bairros...), "regional": c.Regional,
				"tecnologia": pickPeso(g, []string{"GPON", "EPON", "XGS-PON"}, []int{8, 2, 1}),
				"portas":     int64(p), "ocupadas": int64(ocup), "data": d(g.hoje.AddDate(0, 0, -g.r.IntN(3))),
				"lat": arred(c.Lat+raio*math.Sin(ang), 5), "lon": arred(c.Lon+raio*math.Cos(ang), 5),
			})
		}
	}
	return out
}

func (g *gerador) estoque() []map[string]any {
	itens := []struct {
		cod, nome, un string
		min, custo    float64
	}{
		{"MAT-001", "Cabo drop 1F", "m", 2000, 0.85}, {"MAT-002", "Cabo AS-80 12F", "m", 1500, 3.40}, {"MAT-003", "ONU GPON", "un", 120, 165},
		{"MAT-004", "Roteador Wi-Fi 6", "un", 100, 210}, {"MAT-005", "Conector SC/APC", "un", 800, 1.90}, {"MAT-006", "Splitter 1x8", "un", 50, 38},
		{"MAT-007", "Splitter 1x16", "un", 30, 64}, {"MAT-008", "CTO 16 portas", "un", 40, 290}, {"MAT-009", "Caixa de emenda", "un", 25, 340},
		{"MAT-010", "Alça pré-formada", "un", 600, 2.30}, {"MAT-011", "Fita de aço inox", "m", 400, 1.10}, {"MAT-012", "Patch cord SC/APC 3m", "un", 300, 6.50},
	}
	var out []map[string]any
	for _, it := range itens {
		for ri, r := range regionais {
			f := g.r.Float64()
			var saldo float64
			switch {
			case f < 0.15:
				saldo = it.min * g.r.Float64() * 0.5 // crítico
			case f < 0.35:
				saldo = it.min * (0.5 + g.r.Float64()*0.5) // alerta
			default:
				saldo = it.min * (1 + g.r.Float64()*2.5)
			}
			out = append(out, map[string]any{
				"codigo": it.cod, "item": it.nome, "unidade": it.un, "regional": r,
				"saldo": math.Round(saldo), "minimo": it.min, "custo": it.custo,
				"reposicao": d(g.hoje.AddDate(0, 0, 3+ri*6+g.r.IntN(25))),
			})
		}
	}
	return out
}

func (g *gerador) postes() []map[string]any {
	var out []map[string]any
	valor := map[string]float64{"CEMIG": 9.80, "EDP": 11.40, "ENERGISA": 8.90, "ELEKTRO": 10.60}
	for _, c := range Cidades {
		redes := []string{"Acesso"}
		if c.Peso >= 5 {
			redes = append(redes, "Backbone")
		}
		for _, rede := range redes {
			oc := c.Peso * (250 + g.r.IntN(250))
			if rede == "Backbone" {
				oc /= 4
			}
			lic := int(float64(oc) * (0.35 + g.r.Float64()*0.6))
			proj := pickPeso(g, []string{"Aprovado", "Em análise", "Pendente", "Reprovado"}, []int{5, 3, 2, 1})
			if lic > oc*9/10 {
				proj = "Aprovado"
			}
			out = append(out, map[string]any{
				"cidade": c.Nome, "regional": c.Regional, "concessionaria": c.Concessionaria, "rede": rede,
				"ocupados": int64(oc), "licenciados": int64(lic), "valor_poste": valor[c.Concessionaria],
				"projeto": proj, "atualizacao": d(g.hoje.AddDate(0, 0, -g.r.IntN(40))),
			})
		}
	}
	return out
}

func (g *gerador) swap() []map[string]any {
	parceiros := []string{"Algar Telecom", "Vero Internet", "Brisanet", "Ligga", "Unifique", "Giga+ Fibra", "Americanet", "Desktop", "Equinix", "V.tal"}
	pontos := []string{"Belo Horizonte", "São Paulo", "Rio de Janeiro", "Equinix SP4", "Divinópolis", "Lavras", "Taubaté", "Montes Claros", "Unaí", "Brasília", "Sete Lagoas", "São José dos Campos", "Pouso Alegre", "Varginha"}
	var out []map[string]any
	for i := 0; i < 72; i++ {
		tipo := pickPeso(g, []string{"Fibra apagada", "Entroncamento", "Transporte", "Lambda", "Colocation", "Capacidade", "Lan to Lan", "Last mile", "Porta switch", "Link IP", "Transponder"}, []int{6, 2, 3, 3, 2, 4, 2, 2, 1, 2, 1})
		o := pick(g, pontos...)
		de := pick(g, pontos...)
		for de == o {
			de = pick(g, pontos...)
		}
		cel := g.hoje.AddDate(0, -g.r.IntN(60), -g.r.IntN(28))
		anos := pick(g, 2, 3, 5, 10, 15)
		term := cel.AddDate(anos, 0, 0)
		status := "Ativo"
		switch {
		case term.Before(g.hoje):
			status = "Encerrado"
		case cel.After(g.hoje.AddDate(0, -3, 0)):
			status = "Em implantação"
		}
		km, cap := any(nil), any(nil)
		if tipo == "Fibra apagada" || tipo == "Entroncamento" || tipo == "Lambda" || tipo == "Transporte" {
			km = arred(10+g.r.Float64()*380, 1)
		}
		if tipo != "Fibra apagada" && tipo != "Colocation" {
			cap = float64(pick(g, 1, 10, 10, 100, 100, 400))
		}
		out = append(out, map[string]any{
			"codigo": fmt.Sprintf("SWP-%03d", i+1), "parceiro": pick(g, parceiros...), "tipo": tipo,
			"sentido": pickPeso(g, []string{"Cedemos", "Recebemos", "Ambas as partes"}, []int{4, 4, 3}),
			"origem":  o, "destino": de, "km": km, "capacidade": cap, "status": status,
			"conferencia": pickPeso(g, []string{"Conferido", "Pendente", "Divergente"}, []int{12, 3, 1}),
			"celebracao":  d(cel), "termino": d(term), "valor": arred(800+g.r.Float64()*14000, -1),
		})
	}
	return out
}

func (g *gerador) financeiro(b2b, postes []map[string]any) []map[string]any {
	// receita B2B mensal por regional vem dos contratos concluídos; aluguel de postes vem dos licenciados
	aluguel := map[string]float64{}
	for _, p := range postes {
		aluguel[p["regional"].(string)] += float64(p["licenciados"].(int64)) * p["valor_poste"].(float64)
	}
	clientesB2C := map[string]float64{"DIV": 9200, "LAV": 5100, "TAU": 7400, "UNA": 3300, "MOC": 6800}
	var out []map[string]any
	add := func(mes time.Time, tipo, cat, desc, reg string, valor float64) {
		venc := mes.AddDate(0, 0, 9+g.r.IntN(15))
		sit := "Pago"
		switch {
		case !venc.Before(g.hoje) && g.r.Float64() < 0.6: // ainda vai vencer
			sit = "Pendente"
		case venc.Before(g.hoje) && venc.After(g.hoje.AddDate(0, 0, -45)) && g.r.Float64() < 0.06: // esquecido
			sit = "Pendente"
		}
		out = append(out, map[string]any{"data": d(mes), "tipo": tipo, "categoria": cat, "descricao": desc, "regional": reg,
			"valor": arred(valor, 2), "vencimento": d(venc), "situacao": sit})
	}
	inicio := time.Date(g.hoje.Year(), g.hoje.Month(), 1, 0, 0, 0, 0, time.UTC).AddDate(0, -17, 0)
	for m := 0; m < 18; m++ {
		mes := inicio.AddDate(0, m, 0)
		cresc := 1 + float64(m)*0.012
		for _, r := range regionais {
			var b2bMRR float64
			var inst float64
			for _, p := range b2b {
				if p["regional"] != r || p["conclusao"] == nil {
					continue
				}
				c, _ := time.Parse("2006-01-02", p["conclusao"].(string))
				if !c.After(mes.AddDate(0, 1, -1)) {
					b2bMRR += p["mensalidade"].(float64)
				}
				if c.Year() == mes.Year() && c.Month() == mes.Month() {
					inst += p["instalacao"].(float64)
				}
			}
			ruido := func() float64 { return 0.93 + g.r.Float64()*0.14 }
			add(mes, "Receita", "Mensalidades B2C", "Faturamento residencial", r, clientesB2C[r]*cresc*99.9*ruido())
			if b2bMRR > 0 {
				add(mes, "Receita", "Contratos B2B", "Mensalidades corporativas", r, b2bMRR)
			}
			if inst > 0 {
				add(mes, "Receita", "Instalações", "Taxas de instalação B2B", r, inst)
			}
			add(mes, "Despesa", "Aluguel de postes", "Ocupação de postes licenciados", r, aluguel[r])
			add(mes, "Despesa", "Pessoal", "Folha e encargos", r, clientesB2C[r]*cresc*40*ruido())
			add(mes, "Despesa", "Materiais", "Compras de materiais de rede", r, clientesB2C[r]*cresc*14*(0.6+g.r.Float64()*0.9))
			add(mes, "Despesa", "Energia", "Energia de POPs e OLTs", r, clientesB2C[r]*5*ruido())
			add(mes, "Despesa", "Veículos", "Frota e combustível", r, clientesB2C[r]*6*ruido())
			add(mes, "Despesa", "Impostos", "Tributos sobre faturamento", r, clientesB2C[r]*cresc*99.9*0.16*ruido())
		}
		add(mes, "Despesa", "Link / Trânsito IP", "Trânsito IP e PTT", "DIV", 160000*cresc*(0.95+g.r.Float64()*0.1))
		add(mes, "Receita", "Capacidade / SWAP", "Venda de capacidade", "TAU", 21000*(0.8+g.r.Float64()*0.4))
		if g.r.Float64() < 0.3 {
			add(mes, "Despesa", "Outras despesas", "Manutenção emergencial", pick(g, regionais...), 8000+g.r.Float64()*20000)
		}
	}
	return out
}
