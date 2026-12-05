// Registro dos painéis. Para criar uma aba nova: defina o módulo em internal/modulo/definicoes.go,
// crie o arquivo do painel aqui e acrescente-o abaixo e no MENU de main.js.
import b2b from './b2b.js';
import b2c from './b2c.js';
import estoque from './estoque.js';
import financeiro from './financeiro.js';
import postes from './postes.js';
import swap from './swap.js';
import clientes from './clientes.js';
import chamados from './chamados.js';
import os from './os.js';
import rede from './rede.js';
import metas from './metas.js';

export const PAINEIS = { clientes, b2b, b2c, chamados, os, rede, estoque, postes, swap, financeiro, metas };
