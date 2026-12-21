// DOM overlay for online play: choose character → invite (link, copy, share, QR)
// → connected; plus a small HUD and banners while playing.
// Games pass their own character list and language; this module owns the markup.
import { qrSvg } from './qr.js';

const STRINGS = {
  en: {
    play_online: 'Play online',
    choose_title: 'Choose your character',
    choose_sub: 'Your friend gets the other one.',
    invite_title: 'Invite a friend',
    invite_sub: 'Send this link or let them scan the code. Your friend will play as {name}.',
    copy: 'Copy link',
    copied: 'Copied!',
    share: 'Share',
    waiting: 'Waiting for your friend…',
    cancel: 'Cancel',
    joining_title: 'Joining your friend',
    you_will_play: 'You will play as {name}.',
    connecting: 'Connecting…',
    connected: 'Connected!',
    online: 'Online',
    leave: 'Leave',
    away_title: 'Lost connection to your friend',
    away_sub: 'Reconnecting… The game continues when you are both back.',
    play_alone: 'Play alone',
    error_title: "Couldn't connect",
    err_full: 'Two players are already in this game. If one of them leaves, you will join automatically.',
    err_network: "Couldn't start the connection. Check your internet connection and try again.",
    err_version: 'You and your friend have different versions of the game. Reload both pages.',
    err_replaced: 'This game continues in another tab or on another device.',
    err_unsupported: "This browser can't play online. Open the link in Chrome, Safari or Firefox.",
    full_title: 'This game is full',
    replaced_title: 'Playing somewhere else',
    play_here: 'Play here',
    reload: 'Reload',
    found: 'Found your friend. Connecting…',
    slow_join: "Still trying… Check that your friend's game is open. On a phone, the page has to stay on screen.",
    keep_open: 'Keep this page open until your friend joins. On a phone, come back to it after sending the link.',
    blocked_self: "This network doesn't allow a direct connection (common on mobile data). Try Wi-Fi. Still trying…",
    blocked_peer:
      "Your networks can't connect directly (common on mobile data). Try Wi-Fi on one or both devices. Still trying…",
    reconnecting: 'Reconnecting…',
    reconnected: 'Back online',
    new_link: 'New link',
    friend_old_version: 'Your friend has an older version of the game. Ask them to reload the page.',
    retry: 'Try again',
    close: 'Close',
    friend_choosing: 'Your friend is choosing a level…',
    you_are: 'You are {name}',
    switch: 'Switch',
    chat: 'Chat',
    say_something: 'Say something…',
    send: 'Send',
    emoji: 'Emoji',
  },
  es: {
    play_online: 'Jugar en línea',
    choose_title: 'Elige tu personaje',
    choose_sub: 'Tu amigo jugará con el otro.',
    invite_title: 'Invita a un amigo',
    invite_sub: 'Envíale este enlace o que escanee el código. Tu amigo jugará como {name}.',
    copy: 'Copiar enlace',
    copied: '¡Copiado!',
    share: 'Compartir',
    waiting: 'Esperando a tu amigo…',
    cancel: 'Cancelar',
    joining_title: 'Uniéndote a tu amigo',
    you_will_play: 'Jugarás como {name}.',
    connecting: 'Conectando…',
    connected: '¡Conectado!',
    online: 'En línea',
    leave: 'Salir',
    away_title: 'Se perdió la conexión con tu amigo',
    away_sub: 'Reconectando… La partida sigue cuando volváis los dos.',
    play_alone: 'Jugar solo',
    error_title: 'No se pudo conectar',
    err_full: 'Ya hay dos jugadores en esta partida. Si uno se va, entrarás automáticamente.',
    err_network: 'No se pudo iniciar la conexión. Comprueba tu conexión a internet y vuelve a intentarlo.',
    err_version: 'Tenéis versiones distintas del juego. Recargad las dos páginas.',
    err_replaced: 'Esta partida continúa en otra pestaña o en otro dispositivo.',
    err_unsupported: 'Este navegador no permite jugar en línea. Abre el enlace en Chrome, Safari o Firefox.',
    full_title: 'La partida está completa',
    replaced_title: 'Partida abierta en otro sitio',
    play_here: 'Jugar aquí',
    reload: 'Recargar',
    found: 'Hemos encontrado a tu amigo. Conectando…',
    slow_join:
      'Seguimos intentándolo… Comprueba que la partida de tu amigo sigue abierta. En el móvil, la página tiene que estar en pantalla.',
    keep_open:
      'Deja esta página abierta hasta que tu amigo se una. En el móvil, vuelve a ella después de enviar el enlace.',
    blocked_self:
      'Esta red no permite una conexión directa (pasa a menudo con los datos móviles). Prueba con wifi. Seguimos intentándolo…',
    blocked_peer:
      'Vuestras redes no pueden conectarse directamente (pasa a menudo con los datos móviles). Probad con wifi en uno o en los dos dispositivos. Seguimos intentándolo…',
    reconnecting: 'Reconectando…',
    reconnected: 'Conexión recuperada',
    new_link: 'Nuevo enlace',
    friend_old_version: 'Tu amigo tiene una versión antigua del juego. Pídele que recargue la página.',
    retry: 'Reintentar',
    close: 'Cerrar',
    friend_choosing: 'Tu amigo está eligiendo un nivel…',
    you_are: 'Eres {name}',
    switch: 'Cambiar',
    chat: 'Chat',
    say_something: 'Escribe algo…',
    send: 'Enviar',
    emoji: 'Emoji',
  },
  fr: {
    play_online: 'Jouer en ligne',
    choose_title: 'Choisis ton personnage',
    choose_sub: "Ton ami jouera l'autre.",
    invite_title: 'Invite un ami',
    invite_sub: 'Envoie ce lien ou fais scanner le code. Ton ami jouera {name}.',
    copy: 'Copier le lien',
    copied: 'Copié !',
    share: 'Partager',
    waiting: 'En attente de ton ami…',
    cancel: 'Annuler',
    joining_title: 'Connexion à la partie de ton ami',
    you_will_play: 'Tu joueras {name}.',
    connecting: 'Connexion…',
    connected: 'Connecté !',
    online: 'En ligne',
    leave: 'Quitter',
    away_title: 'Connexion avec ton ami perdue',
    away_sub: 'Reconnexion… La partie reprend quand vous êtes tous les deux de retour.',
    play_alone: 'Jouer seul',
    error_title: 'Connexion impossible',
    err_full: "Cette partie a déjà deux joueurs. Si l'un d'eux part, tu la rejoindras automatiquement.",
    err_network: 'Impossible de lancer la connexion. Vérifie ta connexion internet et réessaie.',
    err_version: "Vous n'avez pas la même version du jeu. Rechargez les deux pages.",
    err_replaced: 'Cette partie continue dans un autre onglet ou sur un autre appareil.',
    err_unsupported: 'Ce navigateur ne permet pas de jouer en ligne. Ouvre le lien dans Chrome, Safari ou Firefox.',
    full_title: 'La partie est complète',
    replaced_title: 'Partie ouverte ailleurs',
    play_here: 'Jouer ici',
    reload: 'Recharger',
    found: 'Ami trouvé. Connexion…',
    slow_join:
      "On essaie encore… Vérifie que la partie de ton ami est toujours ouverte. Sur téléphone, la page doit rester à l'écran.",
    keep_open:
      "Garde cette page ouverte jusqu'à l'arrivée de ton ami. Sur téléphone, reviens-y après avoir envoyé le lien.",
    blocked_self:
      'Ce réseau ne permet pas de connexion directe (fréquent avec les données mobiles). Essaie le Wi-Fi. On essaie encore…',
    blocked_peer:
      'Vos réseaux ne peuvent pas se connecter directement (fréquent avec les données mobiles). Essayez le Wi-Fi sur un appareil ou les deux. On essaie encore…',
    reconnecting: 'Reconnexion…',
    reconnected: 'De retour en ligne',
    new_link: 'Nouveau lien',
    friend_old_version: 'Ton ami a une ancienne version du jeu. Demande-lui de recharger la page.',
    retry: 'Réessayer',
    close: 'Fermer',
    friend_choosing: 'Ton ami choisit un niveau…',
    you_are: 'Tu es {name}',
    switch: 'Changer',
    chat: 'Chat',
    say_something: 'Écris quelque chose…',
    send: 'Envoyer',
    emoji: 'Émoji',
  },
  it: {
    play_online: 'Gioca online',
    choose_title: 'Scegli il tuo personaggio',
    choose_sub: "Il tuo amico userà l'altro.",
    invite_title: 'Invita un amico',
    invite_sub: 'Manda questo link o fai scansionare il codice. Il tuo amico giocherà con {name}.',
    copy: 'Copia link',
    copied: 'Copiato!',
    share: 'Condividi',
    waiting: 'In attesa del tuo amico…',
    cancel: 'Annulla',
    joining_title: 'Ti stai unendo al tuo amico',
    you_will_play: 'Giocherai con {name}.',
    connecting: 'Connessione…',
    connected: 'Connesso!',
    online: 'Online',
    leave: 'Esci',
    away_title: 'Connessione con il tuo amico persa',
    away_sub: 'Riconnessione… La partita continua quando siete tornati entrambi.',
    play_alone: 'Gioca da solo',
    error_title: 'Connessione non riuscita',
    err_full: 'Questa partita ha già due giocatori. Se uno esce, entrerai automaticamente.',
    err_network: 'Impossibile avviare la connessione. Controlla la connessione a internet e riprova.',
    err_version: 'Avete versioni diverse del gioco. Ricaricate entrambe le pagine.',
    err_replaced: "Questa partita continua in un'altra scheda o su un altro dispositivo.",
    err_unsupported: 'Questo browser non permette di giocare online. Apri il link in Chrome, Safari o Firefox.',
    full_title: 'La partita è al completo',
    replaced_title: 'Partita aperta altrove',
    play_here: 'Gioca qui',
    reload: 'Ricarica',
    found: 'Amico trovato. Connessione…',
    slow_join:
      'Ci stiamo ancora provando… Controlla che la partita del tuo amico sia ancora aperta. Sul telefono, la pagina deve restare sullo schermo.',
    keep_open:
      'Tieni aperta questa pagina finché il tuo amico non entra. Sul telefono, tornaci dopo aver inviato il link.',
    blocked_self:
      'Questa rete non permette una connessione diretta (succede spesso con i dati mobili). Prova con il Wi-Fi. Ci stiamo ancora provando…',
    blocked_peer:
      'Le vostre reti non riescono a connettersi direttamente (succede spesso con i dati mobili). Provate il Wi-Fi su uno o entrambi i dispositivi. Ci stiamo ancora provando…',
    reconnecting: 'Riconnessione…',
    reconnected: 'Di nuovo online',
    new_link: 'Nuovo link',
    friend_old_version: 'Il tuo amico ha una versione vecchia del gioco. Chiedi al tuo amico di ricaricare la pagina.',
    retry: 'Riprova',
    close: 'Chiudi',
    friend_choosing: 'Il tuo amico sta scegliendo un livello…',
    you_are: 'Sei {name}',
    switch: 'Cambia',
    chat: 'Chat',
    say_something: 'Scrivi qualcosa…',
    send: 'Invia',
    emoji: 'Emoji',
  },
  nl: {
    play_online: 'Online spelen',
    choose_title: 'Kies je personage',
    choose_sub: 'Je vriend speelt de andere.',
    invite_title: 'Nodig een vriend uit',
    invite_sub: 'Stuur deze link of laat de code scannen. Je vriend speelt als {name}.',
    copy: 'Link kopiëren',
    copied: 'Gekopieerd!',
    share: 'Delen',
    waiting: 'Wachten op je vriend…',
    cancel: 'Annuleren',
    joining_title: 'Verbinden met je vriend',
    you_will_play: 'Jij speelt als {name}.',
    connecting: 'Verbinden…',
    connected: 'Verbonden!',
    online: 'Online',
    leave: 'Verlaten',
    away_title: 'De verbinding met je vriend is verbroken',
    away_sub: 'Opnieuw verbinden… Het spel gaat verder als jullie allebei terug zijn.',
    play_alone: 'Alleen spelen',
    error_title: 'Verbinden mislukt',
    err_full: 'Er zitten al twee spelers in dit spel. Als er een weggaat, doe je automatisch mee.',
    err_network: 'De verbinding kon niet starten. Controleer je internetverbinding en probeer het opnieuw.',
    err_version: "Jullie hebben verschillende versies van het spel. Laad beide pagina's opnieuw.",
    err_replaced: 'Dit spel gaat verder in een ander tabblad of op een ander apparaat.',
    err_unsupported: 'In deze browser kun je niet online spelen. Open de link in Chrome, Safari of Firefox.',
    full_title: 'Dit spel is vol',
    replaced_title: 'Je speelt ergens anders',
    play_here: 'Hier spelen',
    reload: 'Opnieuw laden',
    found: 'Je vriend is gevonden. Verbinden…',
    slow_join:
      'We blijven het proberen… Controleer of het spel van je vriend nog openstaat. Op een telefoon moet de pagina in beeld blijven.',
    keep_open:
      'Laat deze pagina open tot je vriend meedoet. Ga op een telefoon terug naar deze pagina nadat je de link hebt verstuurd.',
    blocked_self:
      'Dit netwerk staat geen directe verbinding toe (komt vaak voor bij mobiele data). Probeer wifi. We blijven het proberen…',
    blocked_peer:
      'Jullie netwerken kunnen niet rechtstreeks verbinden (komt vaak voor bij mobiele data). Probeer wifi op een of beide apparaten. We blijven het proberen…',
    reconnecting: 'Opnieuw verbinden…',
    reconnected: 'Weer verbonden',
    new_link: 'Nieuwe link',
    friend_old_version: 'Je vriend heeft een oudere versie van het spel. Vraag of je vriend de pagina opnieuw laadt.',
    retry: 'Opnieuw proberen',
    close: 'Sluiten',
    friend_choosing: 'Je vriend kiest een level…',
    you_are: 'Jij bent {name}',
    switch: 'Wisselen',
    chat: 'Chat',
    say_something: 'Zeg iets…',
    send: 'Versturen',
    emoji: 'Emoji',
  },
  ru: {
    play_online: 'Играть онлайн',
    choose_title: 'Выберите персонажа',
    choose_sub: 'Ваш друг получит другого.',
    invite_title: 'Пригласите друга',
    invite_sub: 'Отправьте эту ссылку или покажите код. Друг будет играть за {name}.',
    copy: 'Копировать ссылку',
    copied: 'Скопировано!',
    share: 'Поделиться',
    waiting: 'Ждём друга…',
    cancel: 'Отмена',
    joining_title: 'Подключение к другу',
    you_will_play: 'Вы играете за {name}.',
    connecting: 'Подключение…',
    connected: 'Подключено!',
    online: 'Онлайн',
    leave: 'Выйти',
    away_title: 'Связь с другом потеряна',
    away_sub: 'Переподключение… Игра продолжится, когда вы оба вернётесь.',
    play_alone: 'Играть одному',
    error_title: 'Не удалось подключиться',
    err_full: 'В этой игре уже два игрока. Если кто-то выйдет, вы подключитесь автоматически.',
    err_network: 'Не удалось начать соединение. Проверьте подключение к интернету и попробуйте ещё раз.',
    err_version: 'У вас разные версии игры. Перезагрузите обе страницы.',
    err_replaced: 'Эта игра продолжается в другой вкладке или на другом устройстве.',
    err_unsupported: 'В этом браузере нельзя играть онлайн. Откройте ссылку в Chrome, Safari или Firefox.',
    full_title: 'Игра заполнена',
    replaced_title: 'Игра открыта в другом месте',
    play_here: 'Играть здесь',
    reload: 'Перезагрузить',
    found: 'Друг найден. Подключение…',
    slow_join: 'Всё ещё пытаемся… Проверьте, что игра друга открыта. На телефоне страница должна оставаться на экране.',
    keep_open:
      'Не закрывайте эту страницу, пока друг не подключится. На телефоне вернитесь на неё после отправки ссылки.',
    blocked_self:
      'Эта сеть не позволяет прямое соединение (часто бывает с мобильным интернетом). Попробуйте Wi-Fi. Продолжаем попытки…',
    blocked_peer:
      'Ваши сети не могут соединиться напрямую (часто бывает с мобильным интернетом). Попробуйте Wi-Fi на одном или обоих устройствах. Продолжаем попытки…',
    reconnecting: 'Переподключение…',
    reconnected: 'Связь восстановлена',
    new_link: 'Новая ссылка',
    friend_old_version: 'У друга старая версия игры. Попросите перезагрузить страницу.',
    retry: 'Повторить',
    close: 'Закрыть',
    friend_choosing: 'Друг выбирает уровень…',
    you_are: 'Вы — {name}',
    switch: 'Сменить',
    chat: 'Чат',
    say_something: 'Напишите что-нибудь…',
    send: 'Отправить',
    emoji: 'Эмодзи',
  },
  de: {
    play_online: 'Online spielen',
    choose_title: 'Wähle deine Figur',
    choose_sub: 'Dein Freund spielt die andere.',
    invite_title: 'Lade einen Freund ein',
    invite_sub: 'Schick diesen Link oder lass den Code scannen. Dein Freund spielt {name}.',
    copy: 'Link kopieren',
    copied: 'Kopiert!',
    share: 'Teilen',
    waiting: 'Warte auf deinen Freund…',
    cancel: 'Abbrechen',
    joining_title: 'Verbinde mit deinem Freund',
    you_will_play: 'Du spielst {name}.',
    connecting: 'Verbinde…',
    connected: 'Verbunden!',
    online: 'Online',
    leave: 'Verlassen',
    away_title: 'Verbindung zu deinem Freund verloren',
    away_sub: 'Verbinde neu… Das Spiel geht weiter, wenn ihr beide zurück seid.',
    play_alone: 'Allein spielen',
    error_title: 'Verbindung fehlgeschlagen',
    err_full: 'In diesem Spiel sind schon zwei Spieler. Wenn einer geht, kommst du automatisch rein.',
    err_network: 'Die Verbindung konnte nicht starten. Prüfe deine Internetverbindung und versuche es erneut.',
    err_version: 'Ihr habt verschiedene Spielversionen. Ladet beide Seiten neu.',
    err_replaced: 'Dieses Spiel läuft in einem anderen Tab oder auf einem anderen Gerät weiter.',
    err_unsupported: 'In diesem Browser kann man nicht online spielen. Öffne den Link in Chrome, Safari oder Firefox.',
    full_title: 'Das Spiel ist voll',
    replaced_title: 'Woanders geöffnet',
    play_here: 'Hier spielen',
    reload: 'Neu laden',
    found: 'Freund gefunden. Verbinde…',
    slow_join:
      'Wir versuchen es weiter… Prüfe, ob das Spiel deines Freundes noch offen ist. Auf dem Handy muss die Seite im Vordergrund bleiben.',
    keep_open:
      'Lass diese Seite offen, bis dein Freund beitritt. Kehre auf dem Handy nach dem Senden des Links hierher zurück.',
    blocked_self:
      'Dieses Netzwerk erlaubt keine direkte Verbindung (das passiert oft bei mobilen Daten). Versuche es mit WLAN. Wir versuchen es weiter…',
    blocked_peer:
      'Eure Netzwerke können sich nicht direkt verbinden (das passiert oft bei mobilen Daten). Versucht es mit WLAN auf einem oder beiden Geräten. Wir versuchen es weiter…',
    reconnecting: 'Verbinde neu…',
    reconnected: 'Wieder verbunden',
    new_link: 'Neuer Link',
    friend_old_version: 'Dein Freund hat eine ältere Spielversion. Bitte deinen Freund, die Seite neu zu laden.',
    retry: 'Erneut versuchen',
    close: 'Schließen',
    friend_choosing: 'Dein Freund wählt ein Level…',
    you_are: 'Du bist {name}',
    switch: 'Wechseln',
    chat: 'Chat',
    say_something: 'Schreib etwas…',
    send: 'Senden',
    emoji: 'Emoji',
  },
};

export const LOBBY_LANGS = Object.keys(STRINGS);

export function translate(lang, key, vars = {}) {
  const dict = STRINGS[lang] || STRINGS.en;
  const text = dict[key] ?? STRINGS.en[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : ''));
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
}

export class Lobby {
  /**
   * @param {object} o
   * @param {() => string} o.getLang   current language code
   * @param {Array<{id:string,name:string,hint:string,accent:string,icon?:string}>} o.characters
   */
  constructor({ getLang, characters }) {
    this.getLang = getLang;
    this.characters = characters;
    this.root = el('div', { class: 'ol-root' });
    document.body.append(this.root);
    // Keys typed while the overlay is open must not move characters or pause the game.
    const swallow = (e) => {
      if (this.overlay) e.stopPropagation();
    };
    window.addEventListener('keydown', swallow, true);
    window.addEventListener('keyup', swallow, true);
  }

  t(key, vars) {
    return translate(this.getLang(), key, vars);
  }

  charById(id) {
    return this.characters.find((c) => c.id === id);
  }

  // ---------- full-screen dialog ----------

  open(card) {
    this.close();
    this.overlay = el('div', { class: 'ol-overlay', role: 'dialog', 'aria-modal': 'true' }, [card]);
    this.root.append(this.overlay);
    const focusable = card.querySelector('button, [href], input');
    focusable && focusable.focus({ preventScroll: true });
  }

  close() {
    if (this.overlay) this.overlay.remove();
    this.overlay = null;
  }

  get isOpen() {
    return !!this.overlay;
  }

  card(title, sub, body = [], actions = []) {
    return el('div', { class: 'ol-card' }, [
      el('h2', { class: 'ol-title', text: title }),
      sub ? el('p', { class: 'ol-sub', text: sub }) : null,
      ...body,
      actions.length ? el('div', { class: 'ol-actions' }, actions) : null,
    ]);
  }

  button(label, onclick, kind = 'secondary') {
    return el('button', { class: `ol-btn ol-btn-${kind}`, type: 'button', text: label, onclick });
  }

  /** Step 1 (host): pick a character. */
  showChooseCharacter({ onPick, onCancel }) {
    const options = this.characters.map((c) =>
      el(
        'button',
        {
          class: 'ol-char',
          type: 'button',
          style: `--accent:${c.accent}`,
          onclick: () => onPick(c.id),
        },
        [
          c.icon ? el('img', { class: 'ol-char-icon', src: c.icon, alt: '' }) : null,
          el('span', { class: 'ol-char-name', text: c.name }),
          el('span', { class: 'ol-char-hint', text: c.hint }),
        ],
      ),
    );
    this.open(
      this.card(this.t('choose_title'), this.t('choose_sub'), [el('div', { class: 'ol-chars' }, options)], [
        this.button(this.t('cancel'), onCancel),
      ]),
    );
  }

  /** A status line with a spinner; setStatusText changes its text. */
  waitLine(text) {
    this.statusText = el('span', { text });
    this.statusLine = el('p', { class: 'ol-status ol-status-wait', role: 'status' }, [
      el('span', { class: 'ol-spinner', 'aria-hidden': 'true' }),
      this.statusText,
    ]);
    return this.statusLine;
  }

  /** A line for advice under the status (setHint); empty until there is some. */
  hintLine(text = '') {
    this.hintEl = el('p', { class: 'ol-hint', text, hidden: !text });
    return this.hintEl;
  }

  setStatusText(text) {
    if (this.statusText && this.statusText.isConnected) this.statusText.textContent = text;
  }

  setHint(text) {
    if (!this.hintEl || !this.hintEl.isConnected) return;
    this.hintEl.textContent = text || '';
    this.hintEl.hidden = !text;
  }

  /**
   * Shows what a PeerLink event means for the player, on the screen that is open.
   * Handles the events that only inform; returns false for the others.
   */
  linkEvent(status, info = {}) {
    switch (status) {
      case 'connecting':
        if (info.slow) this.setHint(this.t('slow_join'));
        return true;
      case 'found':
        this.setStatusText(this.t('found'));
        return true;
      case 'blocked':
        this.setHint(this.t(info.side === 'self' ? 'blocked_self' : 'blocked_peer'));
        return true;
      case 'notice':
        if (info.reason === 'version') this.toast(this.t('friend_old_version'), 6000);
        return true;
      default:
        return false;
    }
  }

  /** Step 2 (host): link, copy, share, QR, waiting status. */
  showInvite({ url, friendCharId, onCancel, onNewLink }) {
    const friend = this.charById(friendCharId);
    const link = el('input', {
      class: 'ol-link',
      type: 'text',
      readonly: true,
      value: url,
      'aria-label': 'Invite link',
      onfocus: (e) => e.target.select(),
    });
    const copyBtn = this.button(this.t('copy'), async () => {
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        link.select();
        document.execCommand && document.execCommand('copy');
      }
      copyBtn.textContent = this.t('copied');
      setTimeout(() => (copyBtn.textContent = this.t('copy')), 1600);
    }, 'primary');
    const actions = [copyBtn];
    if (navigator.share) {
      actions.push(
        this.button(this.t('share'), () => navigator.share({ url, title: document.title }).catch(() => {})),
      );
    }
    if (onNewLink) actions.push(this.button(this.t('new_link'), onNewLink));
    actions.push(this.button(this.t('cancel'), onCancel));

    const qr = el('div', { class: 'ol-qr' });
    qr.innerHTML = qrSvg(url, { label: this.t('invite_title') });
    this.open(
      this.card(
        this.t('invite_title'),
        this.t('invite_sub', { name: friend ? friend.name : '' }),
        [
          el('div', { class: 'ol-invite' }, [
            qr,
            el('div', { class: 'ol-invite-side' }, [link, this.waitLine(this.t('waiting')), this.hintLine(this.t('keep_open'))]),
          ]),
        ],
        actions,
      ),
    );
  }

  /** Guest: connecting screen. */
  showJoining({ myCharId = null, onCancel }) {
    const me = myCharId && this.charById(myCharId);
    this.open(
      this.card(
        this.t('joining_title'),
        me ? this.t('you_will_play', { name: me.name }) : '',
        [this.waitLine(this.t('connecting')), this.hintLine()],
        [this.button(this.t('cancel'), onCancel)],
      ),
    );
  }

  /** Short "Connected! You are Lisa" confirmation, then closes itself. */
  showConnected(myCharId, ms = 1400) {
    const me = this.charById(myCharId);
    const card = this.card(this.t('connected'), me ? this.t('you_are', { name: me.name }) : '', [
      me && me.icon ? el('img', { class: 'ol-char-icon ol-big', src: me.icon, alt: '' }) : null,
    ]);
    this.open(card);
    clearTimeout(this.connectedTimer);
    // closes only itself: another dialog may have taken its place meanwhile
    this.connectedTimer = setTimeout(() => this.overlay && this.overlay.contains(card) && this.close(), ms);
  }

  showAway({ onLeave }) {
    this.open(
      this.card(this.t('away_title'), this.t('away_sub'), [
        el('p', { class: 'ol-status ol-status-wait' }, [el('span', { class: 'ol-spinner' })]),
        this.hintLine(),
      ], [this.button(this.t('play_alone'), onLeave)]),
    );
  }

  /**
   * reason: 'full' (keeps trying: shows a spinner), 'replaced', 'version',
   * 'unsupported' or 'network'. `retryLabel` names the retry button.
   */
  showError({ reason, onRetry, onClose, retryLabel }) {
    const key = {
      full: 'err_full',
      network: 'err_network',
      version: 'err_version',
      replaced: 'err_replaced',
      unsupported: 'err_unsupported',
    }[reason];
    const title = { full: 'full_title', replaced: 'replaced_title' }[reason] || 'error_title';
    const actions = [];
    if (onRetry) actions.push(this.button(retryLabel || this.t('retry'), onRetry, 'primary'));
    actions.push(this.button(this.t('close'), onClose));
    const body = reason === 'full' ? [el('p', { class: 'ol-status ol-status-wait' }, [el('span', { class: 'ol-spinner' })])] : [];
    this.open(this.card(this.t(title), key ? this.t(key) : String(reason || ''), body, actions));
  }

  // ---------- in-game chrome ----------

  /** Small pill: "● Online · 42 ms   You are Lisa   [Leave]". */
  showHud({ myCharId, onLeave, onSwitch, onChat }) {
    this.hideHud();
    const me = this.charById(myCharId);
    this.hudPing = el('span', { class: 'ol-hud-ping' });
    this.hudDot = el('span', { class: 'ol-dot', 'aria-hidden': 'true' });
    this.switchBtn = el('button', {
      class: 'ol-hud-btn ol-hud-switch',
      type: 'button',
      text: this.t('switch'),
      hidden: true,
      onclick: onSwitch,
    });
    this.hudLabel = el('span', { class: 'ol-hud-label', text: this.t('online') });
    this.hud = el('div', { class: 'ol-hud', style: me ? `--accent:${me.accent}` : null }, [
      this.hudDot,
      this.hudLabel,
      this.hudPing,
      me ? el('span', { class: 'ol-hud-me', text: me.name }) : null,
      this.switchBtn,
      onChat
        ? el('button', { class: 'ol-hud-btn ol-hud-chat', type: 'button', text: '💬', title: this.t('chat'), 'aria-label': this.t('chat'), onclick: onChat })
        : null,
      el('button', { class: 'ol-hud-btn', type: 'button', text: this.t('leave'), onclick: onLeave }),
    ]);
    this.root.append(this.hud);
  }

  /** state: 'ok' | 'slow' (high ping) | 'stalled' (nothing heard for a few seconds) | 'away'. */
  setHudPing(rtt, state = 'ok') {
    if (!this.hud) return;
    const lost = state === 'stalled' || state === 'away';
    this.hudPing.textContent = rtt == null || lost ? '' : `${rtt} ms`;
    this.hudLabel.textContent = this.t(lost ? 'reconnecting' : 'online');
    this.hud.dataset.state = state;
  }

  setSwitchVisible(visible) {
    if (this.switchBtn) this.switchBtn.hidden = !visible;
  }

  hideHud() {
    if (this.hud) this.hud.remove();
    this.hud = null;
  }

  /** Persistent message at the top of the screen (e.g. "Your friend is choosing a level…"). */
  banner(text) {
    if (!text) {
      if (this.bannerEl) this.bannerEl.remove();
      this.bannerEl = null;
      return;
    }
    if (!this.bannerEl) {
      this.bannerEl = el('div', { class: 'ol-banner', role: 'status' });
      this.root.append(this.bannerEl);
    }
    this.bannerEl.textContent = text;
  }

  /** Brief message that fades out by itself. */
  toast(text, ms = 2200) {
    const node = el('div', { class: 'ol-toast', role: 'status', text });
    this.root.append(node);
    setTimeout(() => node.classList.add('ol-toast-out'), ms);
    setTimeout(() => node.remove(), ms + 400);
  }
}
