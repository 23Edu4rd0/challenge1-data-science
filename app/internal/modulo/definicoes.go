package modulo

// Listas compartilhadas entre módulos.
var (
	Regionais       = []string{"DIV", "LAV", "TAU", "UNA", "MOC"}
	Concessionarias = []string{"CEMIG", "EDP", "ENERGISA", "ELEKTRO", "CPFL", "DME", "ENEL", "LIGHT", "COPEL", "CELESC", "EQUATORIAL", "NEOENERGIA"}
)

// Indicadores que podem receber meta (o painel de Metas sabe calcular cada um deles).
var Indicadores = []string{
	"Clientes ativos", "Churn mensal (%)", "Crescimento líquido (clientes/mês)", "ARPU (R$)",
	"Projetos B2B entregues no prazo (%)", "Ocupação da rede B2C (%)",
	"SLA de atendimento cumprido (%)", "Satisfação no atendimento (%)", "Tempo médio de solução (h)",
	"Improdutividade de OS (%)", "Disponibilidade da rede (%)", "MTTR da rede (h)",
	"Margem financeira (%)", "Postes regularizados (%)", "Saldos de estoque abaixo do mínimo",
}

func regional() Campo {
	return Campo{Chave: "regional", Rotulo: "Regional", Tipo: Opcao, Opcoes: Regionais, Obrigatorio: true,
		Ajuda: "DIV Divinópolis · LAV Lavras · TAU Taubaté · UNA Unaí · MOC Montes Claros", Aliases: []string{"regiao", "filial"}}
}

func cidade() Campo {
	return Campo{Chave: "cidade", Rotulo: "Cidade", Tipo: Texto, Obrigatorio: true, Aliases: []string{"municipio", "localidade"}}
}

// Todos os módulos, na ordem do menu.
var Todos = []*Modulo{
	{
		ID: "b2b", Nome: "Projetos B2B", Descricao: "Projetos de clientes corporativos: prazos, status, equipes e valores.",
		Campos: []Campo{
			{Chave: "codigo", Rotulo: "Código", Tipo: Texto, Obrigatorio: true, Aliases: []string{"id", "projeto", "os", "numero"}},
			{Chave: "cliente", Rotulo: "Cliente", Tipo: Texto, Obrigatorio: true, Aliases: []string{"razaosocial", "empresa"}},
			cidade(), regional(),
			{Chave: "servico", Rotulo: "Serviço", Tipo: Opcao, Opcoes: []string{"Link dedicado", "Banda larga empresarial", "Lan to Lan", "MPLS", "Fibra apagada", "Colocation"}, Obrigatorio: true, Aliases: []string{"produto"}},
			{Chave: "rede", Rotulo: "Tipo de rede", Tipo: Opcao, Opcoes: []string{"Fibra", "Wireless"}, Obrigatorio: true, Aliases: []string{"tecnologia", "tiporede"}},
			{Chave: "status", Rotulo: "Status", Tipo: Opcao, Opcoes: []string{"Não iniciada", "Em andamento", "Aguardando BP", "Atrasada", "Concluída", "Cancelada"}, Obrigatorio: true, Aliases: []string{"situacao"}},
			{Chave: "prioridade", Rotulo: "Prioridade", Tipo: Opcao, Opcoes: []string{"Baixa", "Média", "Alta", "Atividade Crítica"}, Obrigatorio: true},
			{Chave: "equipe", Rotulo: "Equipe", Tipo: Texto, Aliases: []string{"time", "responsavel"}},
			{Chave: "solicitante", Rotulo: "Solicitante", Tipo: Texto, Aliases: []string{"vendedor", "comercial"}},
			{Chave: "abertura", Rotulo: "Abertura", Tipo: Data, Obrigatorio: true, Aliases: []string{"dataabertura", "criadoem", "data"}},
			{Chave: "prazo", Rotulo: "Prazo", Tipo: Data, Aliases: []string{"dataprazo", "previsao", "entrega"}},
			{Chave: "conclusao", Rotulo: "Conclusão", Tipo: Data, Aliases: []string{"dataconclusao", "concluidoem"}},
			{Chave: "mensalidade", Rotulo: "Mensalidade (R$)", Tipo: Moeda, Aliases: []string{"valormensal", "mrr", "valor"}},
			{Chave: "instalacao", Rotulo: "Instalação (R$)", Tipo: Moeda, Aliases: []string{"valorinstalacao", "taxainstalacao"}},
			{Chave: "aprovado", Rotulo: "Valor aprovado", Tipo: Opcao, Opcoes: []string{"Sim", "Não"}, Aliases: []string{"aprovacao"}},
		},
	},
	{
		ID: "b2c", Nome: "Viabilidade B2C", Descricao: "CTOs, portas e ocupação da rede residencial por cidade e bairro.",
		Campos: []Campo{
			{Chave: "cto", Rotulo: "CTO", Tipo: Texto, Obrigatorio: true, Aliases: []string{"caixa", "codigo", "nomecto"}},
			cidade(),
			{Chave: "bairro", Rotulo: "Bairro", Tipo: Texto},
			regional(),
			{Chave: "tecnologia", Rotulo: "Tecnologia", Tipo: Opcao, Opcoes: []string{"GPON", "EPON", "XGS-PON"}, Aliases: []string{"rede"}},
			{Chave: "portas", Rotulo: "Portas totais", Tipo: Inteiro, Obrigatorio: true, Aliases: []string{"portastotais", "capacidade", "total"}},
			{Chave: "ocupadas", Rotulo: "Portas ocupadas", Tipo: Inteiro, Obrigatorio: true, Aliases: []string{"ematendimento", "usadas", "clientes"}},
			{Chave: "data", Rotulo: "Data do relatório", Tipo: Data, Aliases: []string{"datarelatorio", "atualizacao"}},
			{Chave: "lat", Rotulo: "Latitude", Tipo: Numero, Aliases: []string{"latitude"}},
			{Chave: "lon", Rotulo: "Longitude", Tipo: Numero, Aliases: []string{"lng", "longitude"}},
		},
	},
	{
		ID: "estoque", Nome: "Estoque", Descricao: "Saldo de materiais por regional, mínimos e reposições.",
		Campos: []Campo{
			{Chave: "codigo", Rotulo: "Código", Tipo: Texto, Aliases: []string{"sku", "cod"}},
			{Chave: "item", Rotulo: "Item", Tipo: Texto, Obrigatorio: true, Aliases: []string{"descricao", "material", "produto"}},
			{Chave: "unidade", Rotulo: "Unidade", Tipo: Texto, Aliases: []string{"un", "unidadedemedida"}},
			regional(),
			{Chave: "saldo", Rotulo: "Saldo", Tipo: Numero, Obrigatorio: true, Aliases: []string{"quantidade", "qtd", "balance"}},
			{Chave: "minimo", Rotulo: "Estoque mínimo", Tipo: Numero, Obrigatorio: true, Aliases: []string{"min", "estoqueminimo"}},
			{Chave: "custo", Rotulo: "Custo unitário (R$)", Tipo: Moeda, Aliases: []string{"custounitario", "preco", "valorunitario"}},
			{Chave: "reposicao", Rotulo: "Próxima reposição", Tipo: Data, Aliases: []string{"proximareposicao", "previsao"}},
		},
	},
	{
		ID: "financeiro", Nome: "Financeiro", Descricao: "Receitas e despesas, contas a pagar e a receber.",
		Campos: []Campo{
			{Chave: "data", Rotulo: "Competência", Tipo: Data, Obrigatorio: true, Aliases: []string{"competencia", "datalancamento"}},
			{Chave: "tipo", Rotulo: "Tipo", Tipo: Opcao, Opcoes: []string{"Receita", "Despesa"}, Obrigatorio: true, Aliases: []string{"natureza"}},
			{Chave: "categoria", Rotulo: "Categoria", Tipo: Opcao, Obrigatorio: true, Opcoes: []string{
				"Mensalidades B2C", "Contratos B2B", "Instalações", "Capacidade / SWAP", "Outras receitas",
				"Aluguel de postes", "Pessoal", "Materiais", "Link / Trânsito IP", "Energia", "Veículos", "Impostos", "Outras despesas"}},
			{Chave: "descricao", Rotulo: "Descrição", Tipo: Texto, Aliases: []string{"historico", "obs"}},
			regional(),
			{Chave: "valor", Rotulo: "Valor (R$)", Tipo: Moeda, Obrigatorio: true},
			{Chave: "vencimento", Rotulo: "Vencimento", Tipo: Data, Aliases: []string{"datavencimento"}},
			{Chave: "situacao", Rotulo: "Situação", Tipo: Opcao, Opcoes: []string{"Pago", "Pendente"}, Obrigatorio: true, Aliases: []string{"status"}},
		},
	},
	{
		ID: "postes", Nome: "Postes e concessionárias", Descricao: "Postes ocupados × licenciados e o custo de aluguel por concessionária.",
		Campos: []Campo{
			cidade(), regional(),
			{Chave: "concessionaria", Rotulo: "Concessionária", Tipo: Opcao, Opcoes: Concessionarias, Obrigatorio: true, Aliases: []string{"distribuidora", "energia"}},
			{Chave: "rede", Rotulo: "Rede", Tipo: Opcao, Opcoes: []string{"Acesso", "Backbone"}, Aliases: []string{"tiporede"}},
			{Chave: "ocupados", Rotulo: "Postes ocupados", Tipo: Inteiro, Obrigatorio: true, Aliases: []string{"postesocupados", "postes"}},
			{Chave: "licenciados", Rotulo: "Postes licenciados", Tipo: Inteiro, Obrigatorio: true, Aliases: []string{"posteslicenciados"}},
			{Chave: "valor_poste", Rotulo: "Valor por poste/mês (R$)", Tipo: Moeda, Obrigatorio: true, Aliases: []string{"valorporposte", "aluguel", "valor"}},
			{Chave: "projeto", Rotulo: "Projeto na concessionária", Tipo: Opcao, Opcoes: []string{"Aprovado", "Em análise", "Pendente", "Reprovado"}, Aliases: []string{"situacaoprojeto", "situacao"}},
			{Chave: "atualizacao", Rotulo: "Atualizado em", Tipo: Data, Aliases: []string{"data"}},
		},
	},
	{
		ID: "swap", Nome: "SWAPs", Descricao: "Trocas de capacidade e fibra com parceiros: contratos, rotas e conferência.",
		Campos: []Campo{
			{Chave: "codigo", Rotulo: "Código", Tipo: Texto, Obrigatorio: true, Aliases: []string{"circuito", "id", "contrato"}},
			{Chave: "parceiro", Rotulo: "Parceiro", Tipo: Texto, Obrigatorio: true, Aliases: []string{"operadora", "empresa"}},
			{Chave: "tipo", Rotulo: "Tipo", Tipo: Opcao, Obrigatorio: true, Opcoes: []string{"Fibra apagada", "Entroncamento", "Transporte", "Lambda", "Colocation", "Capacidade", "Lan to Lan", "Last mile", "Porta switch", "Link IP", "Transponder", "Outros"}},
			{Chave: "sentido", Rotulo: "Cessão", Tipo: Opcao, Opcoes: []string{"Cedemos", "Recebemos", "Ambas as partes"}, Obrigatorio: true, Aliases: []string{"cessao", "direcao"}},
			{Chave: "origem", Rotulo: "Origem", Tipo: Texto, Aliases: []string{"pontaa", "de"}},
			{Chave: "destino", Rotulo: "Destino", Tipo: Texto, Aliases: []string{"pontab", "para"}},
			{Chave: "km", Rotulo: "Km de fibra", Tipo: Numero, Aliases: []string{"kmfibra", "distancia"}},
			{Chave: "capacidade", Rotulo: "Capacidade (Gbps)", Tipo: Numero, Aliases: []string{"banda", "gbps"}},
			{Chave: "status", Rotulo: "Status", Tipo: Opcao, Opcoes: []string{"Ativo", "Em implantação", "Encerrado"}, Obrigatorio: true},
			{Chave: "conferencia", Rotulo: "Conferência", Tipo: Opcao, Opcoes: []string{"Conferido", "Pendente", "Divergente"}, Aliases: []string{"documentacao"}},
			{Chave: "celebracao", Rotulo: "Celebração", Tipo: Data, Aliases: []string{"assinatura", "inicio"}},
			{Chave: "termino", Rotulo: "Término", Tipo: Data, Aliases: []string{"fim", "vigencia"}},
			{Chave: "valor", Rotulo: "Valor equivalente/mês (R$)", Tipo: Moeda, Aliases: []string{"valorequivalente"}},
		},
	},
	{
		ID: "clientes", Nome: "Clientes", Descricao: "Base de assinantes por mês: ativações, cancelamentos, churn e ARPU.",
		Campos: []Campo{
			{Chave: "mes", Rotulo: "Mês de referência", Tipo: Data, Obrigatorio: true, Ajuda: "Use o 1º dia do mês", Aliases: []string{"mes", "competencia", "data", "referencia"}},
			regional(),
			{Chave: "plano", Rotulo: "Plano", Tipo: Opcao, Obrigatorio: true, Opcoes: []string{"100 Mega", "300 Mega", "500 Mega", "1 Giga", "Empresarial"}},
			{Chave: "base", Rotulo: "Clientes ativos (fim do mês)", Tipo: Inteiro, Obrigatorio: true, Aliases: []string{"clientes", "ativos", "basefinal"}},
			{Chave: "ativacoes", Rotulo: "Ativações", Tipo: Inteiro, Aliases: []string{"novos", "vendas", "instalacoes"}},
			{Chave: "cancelamentos", Rotulo: "Cancelamentos", Tipo: Inteiro, Aliases: []string{"churn", "cancelados"}},
			{Chave: "preco", Rotulo: "Mensalidade média (R$)", Tipo: Moeda, Aliases: []string{"ticket", "ticketmedio", "arpu", "valor"}},
			{Chave: "canc_preco", Rotulo: "Cancel. por preço", Tipo: Inteiro},
			{Chave: "canc_qualidade", Rotulo: "Cancel. por qualidade", Tipo: Inteiro, Aliases: []string{"cancqualidadetecnica"}},
			{Chave: "canc_mudanca", Rotulo: "Cancel. por mudança", Tipo: Inteiro, Aliases: []string{"cancmudancadeendereco"}},
			{Chave: "canc_concorrencia", Rotulo: "Cancel. pela concorrência", Tipo: Inteiro},
		},
	},
	{
		ID: "chamados", Nome: "Atendimento", Descricao: "Chamados de suporte: fila, SLA, tempo de solução e satisfação.",
		Campos: []Campo{
			{Chave: "protocolo", Rotulo: "Protocolo", Tipo: Texto, Obrigatorio: true, Aliases: []string{"chamado", "ticket", "numero", "id"}},
			{Chave: "cliente", Rotulo: "Cliente", Tipo: Texto, Aliases: []string{"assinante", "contrato"}},
			cidade(), regional(),
			{Chave: "tipo", Rotulo: "Motivo", Tipo: Opcao, Obrigatorio: true, Opcoes: []string{"Sem conexão", "Lentidão", "Instabilidade", "Wi-Fi", "Financeiro", "Mudança de plano", "Mudança de endereço", "Cancelamento", "Outros"}, Aliases: []string{"tipo", "assunto", "categoria"}},
			{Chave: "canal", Rotulo: "Canal", Tipo: Opcao, Opcoes: []string{"Telefone", "WhatsApp", "Chat", "E-mail", "Loja"}},
			{Chave: "abertura", Rotulo: "Abertura", Tipo: DataHora, Obrigatorio: true, Aliases: []string{"abertoem", "dataabertura", "inicio"}},
			{Chave: "fechamento", Rotulo: "Fechamento", Tipo: DataHora, Aliases: []string{"fechadoem", "datafechamento", "resolvidoem", "fim"}},
			{Chave: "status", Rotulo: "Status", Tipo: Opcao, Obrigatorio: true, Opcoes: []string{"Aberto", "Em atendimento", "Aguardando cliente", "Resolvido", "Cancelado"}, Aliases: []string{"situacao"}},
			{Chave: "sla", Rotulo: "SLA (horas)", Tipo: Numero, Ajuda: "Prazo para resolver. Vazio = 24 h", Aliases: []string{"slahoras", "prazo"}},
			{Chave: "atendente", Rotulo: "Atendente", Tipo: Texto, Aliases: []string{"responsavel", "operador"}},
			{Chave: "nota", Rotulo: "Satisfação (1 a 5)", Tipo: Inteiro, Aliases: []string{"csat", "avaliacao", "nps"}},
			{Chave: "reincidente", Rotulo: "Reincidência", Tipo: Opcao, Opcoes: []string{"Sim", "Não"}, Ajuda: "O cliente já tinha aberto chamado pelo mesmo motivo nos últimos 30 dias", Aliases: []string{"reaberto", "reincidencia"}},
		},
	},
	{
		ID: "os", Nome: "Ordens de serviço", Descricao: "Agenda de campo: instalações, reparos, produtividade e improdutivas.",
		Campos: []Campo{
			{Chave: "numero", Rotulo: "Número da OS", Tipo: Texto, Obrigatorio: true, Aliases: []string{"os", "ordem", "numero", "id"}},
			{Chave: "tipo", Rotulo: "Tipo", Tipo: Opcao, Obrigatorio: true, Opcoes: []string{"Instalação", "Reparo", "Mudança de endereço", "Retirada de equipamento", "Manutenção preventiva"}},
			{Chave: "cliente", Rotulo: "Cliente", Tipo: Texto},
			cidade(), regional(),
			{Chave: "tecnico", Rotulo: "Técnico", Tipo: Texto, Obrigatorio: true, Aliases: []string{"equipe", "responsavel"}},
			{Chave: "agendada", Rotulo: "Agendada para", Tipo: Data, Obrigatorio: true, Aliases: []string{"agendamento", "dataagendada", "data"}},
			{Chave: "executada", Rotulo: "Executada em", Tipo: Data, Aliases: []string{"execucao", "dataexecucao", "conclusao"}},
			{Chave: "status", Rotulo: "Status", Tipo: Opcao, Obrigatorio: true, Opcoes: []string{"Agendada", "Em execução", "Concluída", "Improdutiva", "Reagendada", "Cancelada"}, Aliases: []string{"situacao"}},
			{Chave: "motivo", Rotulo: "Motivo da improdutiva", Tipo: Opcao, Opcoes: []string{"Cliente ausente", "Endereço não localizado", "Sem viabilidade técnica", "Falta de material", "Chuva / clima", "Outros"}, Aliases: []string{"motivoimprodutiva"}},
			{Chave: "duracao", Rotulo: "Duração (min)", Tipo: Inteiro, Aliases: []string{"tempo", "minutos", "duracaomin"}},
			{Chave: "protocolo", Rotulo: "Protocolo do chamado", Tipo: Texto, Aliases: []string{"chamado"}},
		},
	},
	{
		ID: "rede", Nome: "Rede (NOC)", Descricao: "Incidentes de rede: quedas, rompimentos, clientes afetados e tempo de reparo.",
		Campos: []Campo{
			{Chave: "codigo", Rotulo: "Código", Tipo: Texto, Obrigatorio: true, Aliases: []string{"incidente", "id", "numero"}},
			{Chave: "tipo", Rotulo: "Tipo", Tipo: Opcao, Obrigatorio: true, Opcoes: []string{"Rompimento de fibra", "Queda de energia", "Falha de equipamento", "Falha de link / trânsito", "Manutenção programada", "Ataque DDoS", "Outros"}, Aliases: []string{"causa", "categoria"}},
			regional(), cidade(),
			{Chave: "equipamento", Rotulo: "POP / equipamento", Tipo: Texto, Aliases: []string{"pop", "olt", "elemento"}},
			{Chave: "inicio", Rotulo: "Início", Tipo: DataHora, Obrigatorio: true, Aliases: []string{"datainicio", "abertura"}},
			{Chave: "fim", Rotulo: "Normalizado em", Tipo: DataHora, Aliases: []string{"datafim", "normalizacao", "fechamento"}},
			{Chave: "clientes", Rotulo: "Clientes afetados", Tipo: Inteiro, Obrigatorio: true, Aliases: []string{"afetados", "impactados"}},
			{Chave: "status", Rotulo: "Status", Tipo: Opcao, Obrigatorio: true, Opcoes: []string{"Em andamento", "Resolvido"}, Aliases: []string{"situacao"}},
			{Chave: "descricao", Rotulo: "Descrição", Tipo: Texto, Aliases: []string{"observacao", "obs", "causaraiz"}},
		},
	},
	{
		ID: "metas", Nome: "Metas", Descricao: "Metas por indicador e regional, comparadas com o resultado atual.",
		Campos: []Campo{
			{Chave: "indicador", Rotulo: "Indicador", Tipo: Opcao, Obrigatorio: true, Opcoes: Indicadores},
			{Chave: "regional", Rotulo: "Regional", Tipo: Opcao, Opcoes: Regionais, Ajuda: "Vazio = empresa toda"},
			{Chave: "valor", Rotulo: "Meta", Tipo: Numero, Obrigatorio: true, Ajuda: "Percentuais como número: 2 = 2%"},
			{Chave: "responsavel", Rotulo: "Responsável", Tipo: Texto},
			{Chave: "observacao", Rotulo: "Observação", Tipo: Texto},
		},
	},
}

// PorID localiza um módulo.
func PorID(id string) *Modulo {
	for _, m := range Todos {
		if m.ID == id {
			return m
		}
	}
	return nil
}
