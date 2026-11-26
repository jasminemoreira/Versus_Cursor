# Etapa 0.2: mini-spike (~5 min)

> **Atualização:** os testes E3 e E4 (truncamento) já foram feitos pelo CLI. Os resultados estão em RESULTADOS.md. **No IDE, rode apenas o E1 e o E2.**

O kit é o mesmo de antes, com três acréscimos:
- a ferramenta MCP `spike_ask`, que testa a elicitation;
- o hook `beforeMCPExecution`, que agora devolve `allow`;
- o arquivo `big/lines.txt`, com 30 mil linhas, para o teste de truncamento.

## Preparação
1. Abra a janela do Cursor na pasta `spike` (WSL).
2. Vá em **Settings (engrenagem) → Tools & MCP** e **desligue e religue** o `versus-spike`. Ele precisa listar **2 ferramentas** (`spike_bump_rule` e `spike_ask`).
3. Abra um **chat novo** (botão **+**) no modo Agent.

## Prompts (um por vez)

**E1: elicitation e aprovação do MCP**
```
Use a ferramenta MCP spike_ask e me diga exatamente o texto que ela retornou.
```
Se aparecer uma janela ou formulário com as opções Alfa, Beta e Gama, escolha **Beta**.

**E2: ferramenta nativa de pergunta**
```
Faça-me uma pergunta de múltipla escolha, com 3 opções, usando a sua ferramenta NATIVA de perguntas ao usuário (não use MCP). Se você não tiver uma, responda apenas "sem ferramenta nativa".
```
Se aparecer uma pergunta com opções, escolha qualquer uma.

**E3: truncamento no Shell**
```
Execute no terminal: seq 1 300000 . Depois diga qual é o último número que aparece na saída que você recebeu e se ela veio truncada (cite literalmente qualquer aviso de truncamento).
```

**E4: truncamento no Grep**
```
Use a sua ferramenta de busca (grep), não o terminal, para procurar "needle" em big/lines.txt mostrando todas as linhas. Diga quantas linhas recebeu, qual a última, e cite literalmente qualquer aviso de truncamento.
```

## Anote à mão
- **E1:** apareceu um **pedido de aprovação** para rodar a ferramenta? Lembre que agora o hook devolve `allow`. E apareceu o **formulário** com Alfa, Beta e Gama? Como ele era: diálogo, dentro do chat ou outro formato?
- **E2:** o agente mostrou uma pergunta com opções clicáveis? Como ela apareceu?

Ao terminar, me avise. Pode colar as respostas ou exportar o chat.
