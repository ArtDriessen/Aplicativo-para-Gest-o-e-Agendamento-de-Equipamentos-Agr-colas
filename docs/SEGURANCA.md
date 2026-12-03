# Segurança e privacidade

Nenhum sistema é totalmente imune a ataques. Estas são as proteções existentes e o que falta.

## Proteções

- Senhas com `scrypt` e sal individual; senha mínima de 10 caracteres
- Limite de tentativas de login por endereço e por conta; limite de cadastros e de pedidos
- Sessão em cookie `HttpOnly`, `Secure`, `SameSite=Strict`, guardada no banco apenas como hash
- Sessões encerradas ao trocar senha, bloquear ou mudar o perfil
- Permissões verificadas no servidor; um associado não acessa dados de outro
- Consultas parametrizadas (injeção de SQL); React sem HTML bruto e política CSP (XSS)
- Verificação de origem e cabeçalho próprio (CSRF)
- Preços e situação calculados no servidor; travas no banco contra reserva dupla
- CPF mascarado na lista; consulta completa fica registrada na auditoria
- Comprovantes: só JPG, PNG ou PDF (conferido pelo conteúdo), até 2 MB, entregues apenas ao dono e à administração, com isolamento (sandbox) e cada acesso registrado
- Proteção contra fórmulas na planilha exportada
- Testes automatizados e atualização de dependências (Dependabot)

## Limitações conhecidas

- Os limites de tentativas ficam em memória: reiniciam junto com o app.
- Quem usar muitos endereços de internet pode atrapalhar logins ou lotar a fila de 200 cadastros pendentes. Um CAPTCHA reduz esse risco.
- Com muitas tentativas erradas, uma conta pode ficar temporariamente indisponível em um aparelho novo.
- Não há verificação de e-mail, segundo fator para administradores nem recuperação de senha automática.
- Pagamentos são conferidos manualmente pela diretoria, que deve comparar o valor com a conta antes de confirmar. Comprovantes de Pix podem ser falsificados.
- Comprovantes ficam no banco de dados; revise o tamanho do banco de tempos em tempos.

## Antes do lançamento

- Ativar segundo fator nas contas do GitHub e da Hostinger
- Configurar e testar a cópia de segurança do banco de dados
- Revisar o aviso de privacidade com a diretoria (LGPD) e indicar um responsável pelos dados
- Contratar uma revisão de segurança independente

## Incidentes

Bloqueie a conta afetada, troque as senhas do banco e da hospedagem, consulte a auditoria e avalie as obrigações de comunicação previstas na LGPD.
