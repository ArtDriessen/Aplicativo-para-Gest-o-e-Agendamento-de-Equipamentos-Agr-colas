# APAGROH Agenda Rural

Gestão e agendamento de máquinas e implementos agrícolas da APAGROH (Venâncio Aires/RS).

## O que o sistema faz

| Funcionalidade | Como funciona |
|---|---|
| Cadastro de associados | O próprio associado se cadastra; a diretoria aprova |
| Equipamentos | Máquinas e implementos, cada um com seu valor por hora |
| Disponibilidade | Calendário mensal e grade de horários |
| Reservas | Por hora ou por dia, com aprovação da diretoria e cancelamento |
| Conflitos | Bloqueados no servidor, inclusive em pedidos simultâneos |
| Histórico | Por associado e por equipamento, com planilha CSV |
| Cobrança | Valor por hora. O associado escolhe pagar após o uso ou no fim do mês, por Pix com comprovante; a diretoria confere |
| Manutenção | Preventiva ou corretiva; bloqueia o equipamento no calendário |
| Administração | Resumo, aprovações, associados, relatórios e auditoria |

Ainda não há pagamento online automático (a estrutura para boleto, cartão e serviços como Mercado Pago está pronta), notificações nem recuperação de senha por e-mail.

## Tecnologia

- Frontend: React (`web/`), pensado primeiro para celular
- Servidor: Node.js sem framework (`server/`)
- Banco: MySQL/MariaDB em produção; SQLite embutido para desenvolvimento

## Rodar no computador

Requer Node.js 22.13 ou superior.

```bash
npm install
cp .env.example .env      # preencha ADMIN_EMAIL e ADMIN_PASSWORD
npm run dev               # http://localhost:3000
npm test
```

## Documentos

- [Publicação na Hostinger](docs/IMPLANTACAO.md)
- [Pagamentos](docs/PAGAMENTOS.md)
- [Segurança e privacidade](docs/SEGURANCA.md)
- [Android e iOS](docs/MOBILE.md)
