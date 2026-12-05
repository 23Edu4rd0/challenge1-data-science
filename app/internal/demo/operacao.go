package demo

import (
	"fmt"
	"math"
	"time"
)

// Base de clientes de cada regional no início da série (a mesma usada no faturamento B2C).
var clientesIniciais = map[string]float64{"DIV": 9200, "LAV": 5100, "TAU": 7400, "UNA": 3300, "MOC": 6800}

func dh(t time.Time) string { return t.Format("2006-01-02 15:04") }

func (g *gerador) normal() float64 { return g.r.NormFloat64() }

// ---- clientes: série mensal por regional e plano ----

func (g *gerador) clientes() []map[string]any {
	planos := []string{"100 Mega", "300 Mega", "500 Mega", "1 Giga", "Empresarial"}
	fatia := []float64{0.16, 0.40, 0.29, 0.12, 0.03}
	preco := []float64{79.9, 99.9, 129.9, 199.9, 349.9}
	churnPlano := []float64{1.35, 1.05, 0.95, 0.7, 0.6}
	churnReg := map[string]float64{"DIV": 0.016, "LAV": 0.021, "TAU": 0.019, "UNA": 0.029, "MOC": 0.014}
	qualidade := map[string]float64{"DIV": 0.2, "LAV": 0.25, "TAU": 0.22, "UNA": 0.42, "MOC": 0.18}
	inicio := time.Date(g.hoje.Year(), g.hoje.Month(), 1, 0, 0, 0, 0, time.UTC).AddDate(0, -17, 0)
	var out []map[string]any
	for _, r := range regionais {
		for p, plano := range planos {
			base := clientesIniciais[r] * fatia[p]
			for m := 0; m < 18; m++ {
				mes := inicio.AddDate(0, m, 0)
				sazonal := 1 + 0.15*math.Sin(float64(mes.Month())/12*2*math.Pi) // mais vendas no começo do ano
				// migração para planos maiores: 100 Mega perde, 500 Mega e 1 Giga ganham
				vendas := []float64{0.014, 0.022, 0.032, 0.04, 0.02}[p]
				at := math.Round(base * vendas * sazonal * (0.85 + g.r.Float64()*0.3))
				churn := churnReg[r] * churnPlano[p] * (0.85 + g.r.Float64()*0.3)
				if r == "UNA" && m >= 12 && m <= 14 { // pico de cancelamentos por problemas de rede
					churn *= 1.6
				}
				canc := math.Round(base * churn)
				base = base + at - canc
				q := qualidade[r]
				if r == "UNA" && m >= 12 && m <= 14 {
					q += 0.2
				}
				cq := math.Round(canc * q)
				cp := math.Round(canc * (0.38 - q/3))
				cc := math.Round(canc * 0.17)
				cm := math.Max(0, canc-cq-cp-cc)
				out = append(out, map[string]any{
					"mes": d(mes), "regional": r, "plano": plano, "base": int64(math.Round(base)),
					"ativacoes": int64(at), "cancelamentos": int64(canc),
					"preco":      arred(preco[p]*(1+float64(m)*0.003)*(0.97+g.r.Float64()*0.04), 2),
					"canc_preco": int64(cp), "canc_qualidade": int64(cq), "canc_mudanca": int64(cm), "canc_concorrencia": int64(cc),
				})
			}
		}
	}
	return out
}

// ---- atendimento ----

var atendentes = []string{"Aline Costa", "Bruno Faria", "Camila Duarte", "Daniel Prado", "Elaine Moura", "Felipe Nunes", "Gabriela Torres", "Henrique Sá", "Isabela Lopes"}

func (g *gerador) chamados() []map[string]any {
	tipos := []string{"Sem conexão", "Lentidão", "Instabilidade", "Wi-Fi", "Financeiro", "Mudança de plano", "Mudança de endereço", "Cancelamento", "Outros"}
	pesos := []int{24, 16, 12, 14, 15, 6, 5, 4, 4}
	sla := map[string]float64{"Sem conexão": 8, "Lentidão": 24, "Instabilidade": 24, "Wi-Fi": 24, "Financeiro": 48, "Mudança de plano": 48, "Mudança de endereço": 72, "Cancelamento": 24, "Outros": 48}
	lento := map[string]float64{"DIV": 0.9, "LAV": 1.0, "TAU": 1.05, "UNA": 1.6, "MOC": 0.85}
	horas := []int{0, 0, 0, 0, 0, 0, 1, 3, 7, 10, 10, 9, 7, 7, 8, 8, 8, 8, 9, 10, 9, 7, 4, 2}
	agora := g.agora
	var out []map[string]any
	n := 0
	for dia := 90; dia >= 0; dia-- {
		data := g.hoje.AddDate(0, 0, -dia)
		qtd := 16 + g.r.IntN(8)
		switch data.Weekday() {
		case time.Monday:
			qtd = qtd * 13 / 10
		case time.Saturday:
			qtd = qtd * 6 / 10
		case time.Sunday:
			qtd = qtd * 4 / 10
		}
		if dia == 37 { // dia do rompimento grande: pico de chamados
			qtd *= 3
		}
		for i := 0; i < qtd; i++ {
			h := 0
			{
				tot := 0
				for _, p := range horas {
					tot += p
				}
				x := g.r.IntN(tot)
				for hh, p := range horas {
					if x -= p; x < 0 {
						h = hh
						break
					}
				}
			}
			ab := data.Add(time.Duration(h)*time.Hour + time.Duration(g.r.IntN(60))*time.Minute)
			if ab.After(agora) {
				continue
			}
			n++
			c := g.cidade()
			tipo := pickPeso(g, tipos, pesos)
			if dia == 37 && g.r.Float64() < 0.6 {
				tipo = "Sem conexão"
			}
			s := sla[tipo]
			dur := s * math.Exp(-0.75+0.65*g.normal()) * lento[c.Regional]
			fecha := ab.Add(time.Duration(dur * float64(time.Hour)))
			reg := map[string]any{
				"protocolo": fmt.Sprintf("AT-%s-%05d", ab.Format("0601"), n), "cliente": fmt.Sprintf("Contrato %06d", 100000+g.r.IntN(60000)),
				"cidade": c.Nome, "regional": c.Regional, "tipo": tipo,
				"canal":    pickPeso(g, []string{"WhatsApp", "Telefone", "Chat", "E-mail", "Loja"}, []int{45, 30, 12, 5, 8}),
				"abertura": dh(ab), "sla": s, "atendente": pick(g, atendentes...),
				"reincidente": pickPeso(g, []string{"Não", "Sim"}, []int{88, 12}),
			}
			switch {
			case fecha.After(agora):
				reg["status"] = pickPeso(g, []string{"Aberto", "Em atendimento", "Aguardando cliente"}, []int{3, 4, 2})
			case g.r.Float64() < 0.02:
				reg["status"], reg["fechamento"] = "Cancelado", dh(fecha)
			default:
				reg["status"], reg["fechamento"] = "Resolvido", dh(fecha)
				if g.r.Float64() < 0.62 {
					nota := 5 - int(math.Abs(g.normal())*1.1)
					if dur > s {
						nota -= 1 + g.r.IntN(2)
					}
					reg["nota"] = int64(max(1, min(5, nota)))
				}
			}
			out = append(out, reg)
		}
	}
	return out
}

// ---- ordens de serviço ----

var tecnicos = map[string][]string{
	"DIV": {"Equipe DIV 01", "Equipe DIV 02", "Equipe DIV 03"},
	"LAV": {"Equipe LAV 01", "Equipe LAV 02"},
	"TAU": {"Equipe TAU 01", "Equipe TAU 02", "Equipe TAU 03"},
	"UNA": {"Equipe UNA 01"},
	"MOC": {"Equipe MOC 01", "Equipe MOC 02", "Equipe MOC 03"},
}

func (g *gerador) os() []map[string]any {
	tipos := []string{"Instalação", "Reparo", "Mudança de endereço", "Retirada de equipamento", "Manutenção preventiva"}
	pesos := []int{44, 34, 10, 8, 4}
	durMedia := map[string]float64{"Instalação": 95, "Reparo": 55, "Mudança de endereço": 110, "Retirada de equipamento": 30, "Manutenção preventiva": 140}
	motivos := []string{"Cliente ausente", "Endereço não localizado", "Sem viabilidade técnica", "Falta de material", "Chuva / clima", "Outros"}
	var out []map[string]any
	n := 0
	for dia := -75; dia <= 14; dia++ {
		data := g.hoje.AddDate(0, 0, dia)
		if data.Weekday() == time.Sunday {
			continue
		}
		qtd := 22 + g.r.IntN(10)
		if data.Weekday() == time.Saturday {
			qtd /= 2
		}
		if dia > 0 { // a agenda futura ainda está enchendo
			qtd = qtd * max(2, 15-dia) / 15
		}
		for i := 0; i < qtd; i++ {
			n++
			c := g.cidade()
			tipo := pickPeso(g, tipos, pesos)
			reg := map[string]any{
				"numero": fmt.Sprintf("OS-%06d", 240000+n), "tipo": tipo, "cliente": fmt.Sprintf("Contrato %06d", 100000+g.r.IntN(60000)),
				"cidade": c.Nome, "regional": c.Regional, "tecnico": pick(g, tecnicos[c.Regional]...), "agendada": d(data),
			}
			if tipo == "Reparo" && g.r.Float64() < 0.7 {
				reg["protocolo"] = fmt.Sprintf("AT-%s-%05d", data.Format("0601"), g.r.IntN(1500)+1)
			}
			improd := 0.08
			if c.Regional == "UNA" {
				improd = 0.14
			}
			switch {
			case dia > 0:
				reg["status"] = pickPeso(g, []string{"Agendada", "Reagendada"}, []int{9, 1})
			case dia == 0:
				reg["status"] = pickPeso(g, []string{"Agendada", "Em execução", "Concluída"}, []int{4, 3, 3})
			default:
				x := g.r.Float64()
				switch {
				case x < improd:
					reg["status"], reg["motivo"] = "Improdutiva", pickPeso(g, motivos, []int{45, 12, 10, 14, 12, 7})
					reg["executada"] = d(data)
				case x < improd+0.04:
					reg["status"] = "Cancelada"
				case x < improd+0.07 && dia > -5:
					reg["status"] = "Reagendada"
				default:
					reg["status"] = "Concluída"
				}
			}
			if reg["status"] == "Concluída" {
				exec := data
				if g.r.Float64() < 0.12 {
					exec = data.AddDate(0, 0, 1+g.r.IntN(2))
					if exec.After(g.hoje) {
						exec = g.hoje
					}
				}
				reg["executada"] = d(exec)
				reg["duracao"] = int64(math.Max(15, math.Round(durMedia[tipo]*math.Exp(0.35*g.normal()))))
			}
			out = append(out, reg)
		}
	}
	return out
}

// ---- incidentes de rede (NOC) ----

func (g *gerador) rede() []map[string]any {
	tipos := []string{"Rompimento de fibra", "Queda de energia", "Falha de equipamento", "Falha de link / trânsito", "Manutenção programada", "Ataque DDoS", "Outros"}
	pesos := []int{34, 20, 18, 9, 13, 3, 3}
	afetados := map[string][2]float64{"Rompimento de fibra": {60, 1400}, "Queda de energia": {150, 2500}, "Falha de equipamento": {200, 2200},
		"Falha de link / trânsito": {1500, 9000}, "Manutenção programada": {100, 900}, "Ataque DDoS": {800, 6000}, "Outros": {30, 400}}
	duracao := map[string][2]float64{"Rompimento de fibra": {2, 9}, "Queda de energia": {0.8, 5}, "Falha de equipamento": {0.5, 4},
		"Falha de link / trânsito": {0.3, 2.5}, "Manutenção programada": {1, 3}, "Ataque DDoS": {0.2, 1.2}, "Outros": {0.5, 3}}
	descr := map[string][]string{
		"Rompimento de fibra":      {"Cabo rompido por caminhão", "Poda de árvore atingiu o cabo", "Vandalismo na caixa de emenda", "Obra da prefeitura rompeu o backbone"},
		"Queda de energia":         {"Falta de energia no POP, banco de baterias esgotou", "Queda da concessionária no bairro", "Gerador não partiu"},
		"Falha de equipamento":     {"Placa da OLT travou", "Fonte do switch queimou", "Reinício inesperado do roteador de borda"},
		"Falha de link / trânsito": {"Operadora de trânsito com falha no PTT", "Link principal caiu, contingência assumiu com congestionamento"},
		"Manutenção programada":    {"Troca de placa da OLT", "Atualização de firmware", "Remanejamento de rota de backbone"},
		"Ataque DDoS":              {"Ataque volumétrico mitigado no upstream"},
		"Outros":                   {"Configuração incorreta revertida", "Falha no DNS recursivo"},
	}
	agora := g.agora
	var out []map[string]any
	n := 0
	for dia := 365; dia >= 0; dia-- {
		p := 0.45
		if dia == 37 {
			p = 1
		}
		for g.r.Float64() < p {
			p *= 0.35
			n++
			tipo := pickPeso(g, tipos, pesos)
			c := g.cidade()
			if c.Regional == "UNA" && g.r.Float64() < 0.4 && tipo == "Outros" {
				tipo = "Rompimento de fibra"
			}
			hora := time.Duration(g.r.IntN(24*60)) * time.Minute
			if tipo == "Manutenção programada" {
				hora = time.Duration(60+g.r.IntN(180)) * time.Minute // madrugada
			}
			ini := g.hoje.AddDate(0, 0, -dia).Add(hora)
			if ini.After(agora) {
				continue
			}
			a, dd := afetados[tipo], duracao[tipo]
			cli := a[0] + g.r.Float64()*(a[1]-a[0])
			horas := dd[0] + g.r.Float64()*(dd[1]-dd[0])
			if c.Regional == "UNA" {
				horas *= 1.5 // regional distante: equipe demora mais a chegar
			}
			if dia == 37 && n%2 == 1 {
				tipo, cli, horas = "Rompimento de fibra", 5400, 11.5
			}
			reg := map[string]any{
				"codigo": fmt.Sprintf("NOC-%s-%03d", ini.Format("0601"), n), "tipo": tipo, "regional": c.Regional, "cidade": c.Nome,
				"equipamento": fmt.Sprintf("OLT-%s-%02d", c.Regional, 1+g.r.IntN(4)), "inicio": dh(ini), "clientes": int64(math.Round(cli)),
				"descricao": pick(g, descr[tipo]...),
			}
			if tipo == "Falha de link / trânsito" || tipo == "Ataque DDoS" {
				reg["equipamento"] = "Borda " + pick(g, "BH", "SP")
			}
			fim := ini.Add(time.Duration(horas * float64(time.Hour)))
			if fim.After(agora) {
				reg["status"] = "Em andamento"
			} else {
				reg["status"], reg["fim"] = "Resolvido", dh(fim)
			}
			out = append(out, reg)
		}
	}
	// um rompimento acontecendo agora, para o NOC ter o que mostrar
	ini := agora.Add(-95 * time.Minute)
	out = append(out, map[string]any{
		"codigo": fmt.Sprintf("NOC-%s-%03d", ini.Format("0601"), n+1), "tipo": "Rompimento de fibra", "regional": "MOC", "cidade": "Montes Claros",
		"equipamento": "OLT-MOC-02", "inicio": dh(ini), "clientes": int64(1840), "status": "Em andamento",
		"descricao": "Cabo do backbone rompido na Av. Deputado Esteves Rodrigues; equipe a caminho",
	})
	return out
}

// ---- metas ----

func metas() []map[string]any {
	m := func(ind string, reg any, v float64, resp string) map[string]any {
		return map[string]any{"indicador": ind, "regional": reg, "valor": v, "responsavel": resp}
	}
	out := []map[string]any{
		m("Clientes ativos", nil, 38000, "Diretoria comercial"),
		m("Churn mensal (%)", nil, 1.8, "Retenção"),
		m("Crescimento líquido (clientes/mês)", nil, 450, "Diretoria comercial"),
		m("ARPU (R$)", nil, 118, "Diretoria comercial"),
		m("Projetos B2B entregues no prazo (%)", nil, 85, "Coordenação B2B"),
		m("SLA de atendimento cumprido (%)", nil, 90, "Coordenação de suporte"),
		m("Satisfação no atendimento (%)", nil, 85, "Coordenação de suporte"),
		m("Tempo médio de solução (h)", nil, 10, "Coordenação de suporte"),
		m("Improdutividade de OS (%)", nil, 7, "Coordenação de campo"),
		m("Disponibilidade da rede (%)", nil, 99.9, "NOC"),
		m("MTTR da rede (h)", nil, 4, "NOC"),
		m("Margem financeira (%)", nil, 15, "Financeiro"),
		m("Postes regularizados (%)", nil, 85, "Regulatório"),
	}
	for i, r := range regionais {
		out = append(out, m("Churn mensal (%)", r, []float64{1.5, 2.0, 1.8, 2.2, 1.4}[i], "Gerente "+r))
	}
	for _, r := range regionais {
		out = append(out, m("SLA de atendimento cumprido (%)", r, 90, "Gerente "+r))
	}
	return out
}

// imperfeicoes coloca alguns problemas reais de cadastro, para a tela de qualidade dos dados ter o que mostrar.
func imperfeicoes(mods map[string][]map[string]any) {
	b2c := mods["b2c"]
	dup := map[string]any{}
	for k, v := range b2c[10] {
		dup[k] = v
	}
	dup["data"] = b2c[10]["data"]
	mods["b2c"] = append(b2c, dup) // CTO cadastrada duas vezes
	n := 0
	for _, p := range mods["b2b"] {
		if p["status"] == "Concluída" && n < 3 {
			p["conclusao"] = nil // concluído sem data de conclusão
			n++
		}
	}
	mods["postes"][4]["licenciados"] = mods["postes"][4]["ocupados"].(int64) + 37 // mais licenças que postes ocupados
	mods["estoque"][7]["custo"] = nil                                             // item sem custo
}
