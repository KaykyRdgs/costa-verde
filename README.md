# GTA-7

Sandbox criminal 3D em terceira pessoa para navegador, ambientado em uma cidade litorânea fictícia inspirada no Rio de Janeiro. O primeiro marco inclui direção arcade, entrar e sair de carros, combate, polícia, nível de procurado, três missões encadeadas, HUD, controles desktop/celular, minimapa circular e salvamento local.

## Executar localmente

```bash
pnpm install
pnpm dev
```

Abra o endereço exibido pelo Vite, normalmente `http://localhost:5173`.

## Validar o projeto

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm smoke
```

O smoke test usa Chromium e salva capturas em `shots/`.

## Controles

No teclado, use `WASD` para movimentar, mouse para olhar, `Shift` para correr, `Espaço` para pular, `F` ou `E` para entrar/sair de veículos e interagir, botão esquerdo para atirar, botão direito para mirar, `M` ou `Tab` para abrir o telefone e `Esc` para pausar.

No celular, arraste o lado direito para olhar e utilize os botões contextuais da HUD. Para movimentação, use teclado ou controle compatível, como o GameSir X5 Lite.

## Organização

- `src/engine/`: loop fixo, input, física, renderer, áudio, save e i18n.
- `src/game/`: cidade procedural, jogador, veículos, trânsito, combate, polícia, missões e orquestração.
- `src/ui/`: HUD, telefone, loja, telas e minimapa circular.
- `src/styles/main.css`: apresentação responsiva da interface.

## GitHub

Repositório público: https://github.com/KaykyRdgs/costa-verde
