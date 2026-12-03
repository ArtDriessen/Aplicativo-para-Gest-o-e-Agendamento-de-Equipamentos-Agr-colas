# Pagamentos

## Como funciona hoje

O valor do aluguel é **por hora**, definido pelo administrador no cadastro de cada máquina. Uma reserva de
"dia inteiro" vale o horário de funcionamento inteiro (padrão: 14 h por dia). Quando a diretoria conclui o uso,
pode informar as horas realmente trabalhadas; se nada foi pago ainda, o total passa a ser horas × valor da hora.

O associado escolhe, **em cada reserva**, como prefere pagar (e pode trocar enquanto nada foi enviado):

| Forma | Como é |
|---|---|
| Após o uso | Pix direto para a conta da APAGROH. O associado informa o pagamento e anexa o comprovante |
| No fim do mês | Um único Pix com todos os usos do mês; um só envio e um só comprovante |

A diretoria confere cada envio na aba **Pagamentos** do painel e confirma ou recusa. Ao recusar, as reservas
voltam a ficar pendentes. A chave Pix e o nome do titular são cadastrados nessa mesma aba.

Comprovantes: foto (JPG/PNG) ou PDF de até 2 MB. O servidor confere o conteúdo real do arquivo e só o entrega ao
dono e à administração. Fotos são reduzidas no celular antes do envio.

## Estrutura pronta para um serviço de pagamento

- Tabela `payments`: método (`pix`, `boleto`, `cartao`), `provider`, `provider_ref`, valor, situação e comprovante.
- `server/payments/providers.js`: lista de métodos e provedores. Hoje só `pix` está ligado, atendido pelo provedor `manual`.
  Boleto e cartão existem na estrutura, mas desligados (`enabled: false`).

Para integrar Mercado Pago, Pagar.me, InfinitePay ou outro:

1. Crie o provedor com `createCharge(...)` (gera a cobrança e devolve o `providerRef`) e `parseWebhook(...)`
   (lê a confirmação enviada pelo serviço), seguindo a documentação do próprio serviço.
2. Registre-o em `PROVIDERS` e aponte o método em `METHODS` com `enabled: true`.
3. Adicione a rota que recebe o webhook, **conferindo a assinatura** do serviço, e que muda o pagamento para
   `confirmado` (o mesmo que a diretoria faz hoje). Guarde as chaves do serviço em variáveis de ambiente.
4. Mostre o QR Code, o boleto ou o formulário de cartão na tela Pagamentos.

Cartão: use sempre a tela do próprio serviço. O sistema nunca deve receber nem guardar número de cartão.
