import { AIRCRAFT } from '../data/aircraft.js';
import { WEAPONS } from '../data/weapons.js';
import { COMBAT, RENDER } from '../game/config.js';

const number = new Intl.NumberFormat();
const coinLabel = (amount) => `${number.format(amount)} ${amount === 1 ? 'coin' : 'coins'}`;
const CATALOGS = { aircraft: AIRCRAFT, weapon: WEAPONS };
const RATINGS = ['speed', 'agility', 'armour', 'fuel'];

export class LoadoutScreen {
  #element;
  #list;
  #details;
  #balance;
  #notice;
  #action;
  #profile;
  #handlers;
  #kind = 'aircraft';
  #selected;
  #busy = false;

  constructor(root, profile, handlers) {
    this.#profile = profile;
    this.#handlers = handlers;
    this.#element = document.createElement('section');
    this.#element.className = 'screen loadout is-hidden';
    this.#element.setAttribute('aria-labelledby', 'loadout-title');
    this.#element.innerHTML = `
      <div class="loadout-inner">
        <header class="loadout-bar">
          <button class="btn ghost loadout-back" type="button">← Back</button>
          <nav class="loadout-nav" aria-label="Loadout">
            <button type="button" data-section="aircraft">Hangar</button>
            <button type="button" data-section="weapon">Weapon shop</button>
          </nav>
          <output class="loadout-balance" aria-label="Coin balance"></output>
        </header>
        <h2 id="loadout-title">Hangar</h2>
        <div class="loadout-layout">
          <div class="loadout-list" role="group"></div>
          <div class="loadout-right">
            <div class="loadout-details"></div>
            <div class="loadout-footer">
              <button class="btn primary loadout-action" type="button"></button>
              <p class="loadout-status" role="status"></p>
            </div>
          </div>
        </div>
      </div>`;
    this.#list = this.#element.querySelector('.loadout-list');
    this.#details = this.#element.querySelector('.loadout-details');
    this.#balance = this.#element.querySelector('.loadout-balance');
    this.#notice = this.#element.querySelector('.loadout-status');
    this.#action = this.#element.querySelector('.loadout-action');
    this.#action.addEventListener('click', () => this.#select());
    this.#element.querySelector('.loadout-back').addEventListener('click', handlers.onBack);
    this.#element.querySelectorAll('[data-section]').forEach((button) => {
      button.addEventListener('click', () => handlers.onSection(button.dataset.section));
    });
    // The flight input handler lives on window. Keep keyboard controls native in this screen.
    this.#element.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        handlers.onBack();
      }
    });
    root.append(this.#element);
  }

  show(kind, origin) {
    const wasHidden = this.#element.classList.contains('is-hidden');
    if (!wasHidden && this.#kind === kind) {
      this.#refresh();
      return;
    }
    this.#kind = kind;
    this.#selected = this.#profile.equipped(kind);
    this.#element.querySelector('h2').textContent = kind === 'aircraft' ? 'Hangar' : 'Weapon shop';
    this.#element.querySelector('.loadout-back').textContent =
      origin === 'results' ? '← Flight results' : '← Main menu';
    this.#list.setAttribute('aria-label', kind === 'aircraft' ? 'Aircraft' : 'Weapons');
    for (const button of this.#element.querySelectorAll('[data-section]')) {
      button.setAttribute('aria-pressed', String(button.dataset.section === kind));
    }
    this.#element.classList.remove('is-hidden');
    this.#element.scrollTop = 0;
    this.#list.replaceChildren(...CATALOGS[kind].map((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'loadout-item';
      button.dataset.item = item.id;
      button.innerHTML = `<strong>${item.name}</strong><span></span>`;
      button.addEventListener('click', () => {
        this.#selected = item.id;
        this.#showSelected();
      });
      return button;
    }));
    this.#showSelected();
    if (wasHidden) this.#element.querySelector('.loadout-back').focus({ preventScroll: true });
  }

  #showSelected() {
    const kind = this.#kind;
    const item = CATALOGS[kind].find(({ id }) => id === this.#selected);
    this.#refresh();
    if (kind === 'aircraft') {
      this.#details.innerHTML = `
        <div class="loadout-visual">
          <canvas role="img" aria-label="${item.name} aircraft preview" width="1" height="1"></canvas>
          <span class="loadout-serial">${item.markings.serial}</span>
        </div>
        <div class="loadout-specs">
          <div><h3>${item.name}</h3><p>${item.role}</p></div>
          <dl class="loadout-ratings">${RATINGS.map((name) => `
            <div><dt>${name}</dt><dd><meter min="0" max="10" value="${item.attributes[name]}"></meter><span>${item.attributes[name]}/10</span></dd></div>
          `).join('')}</dl>
        </div>`;
      const canvas = this.#details.querySelector('canvas');
      this.#handlers.onPreview(item.id, canvas).catch((error) => {
        if (canvas.isConnected) {
          canvas.hidden = true;
          this.#notice.textContent = 'Aircraft preview unavailable.';
        }
        console.error('[SkyCombat] aircraft preview failed', error);
      });
    } else {
      const ticks = (scale) => Math.ceil(COMBAT.gun.cooldown * scale / RENDER.fixedStep);
      const rate = (ticks(1) / ticks(item.cooldownScale)).toFixed(2);
      this.#details.innerHTML = `
        <div class="loadout-weapon">
          <h3>${item.name}</h3><p>${item.description}</p>
          <dl class="loadout-weapon-stats">
            <div><dt>Damage per hit</dt><dd>${item.damageScale.toFixed(2)}×</dd></div>
            <div><dt>Fire rate</dt><dd>${rate}×</dd></div>
          </dl>
          <p class="loadout-comparison">Compared with the standard cannon</p>
        </div>`;
    }
  }

  #refresh(message) {
    const kind = this.#kind;
    const catalog = CATALOGS[kind];
    const equipped = this.#profile.equipped(kind);
    const balance = this.#profile.balance;
    const item = catalog.find(({ id }) => id === this.#selected);
    const owned = this.#profile.owns(kind, item.id);
    const short = !owned && balance < item.price;
    this.#balance.textContent = coinLabel(balance);
    for (const button of this.#list.children) {
      const entry = catalog.find(({ id }) => id === button.dataset.item);
      button.setAttribute('aria-pressed', String(entry.id === item.id));
      button.lastElementChild.textContent = entry.id === equipped ? 'Equipped'
        : this.#profile.owns(kind, entry.id) ? 'Owned' : coinLabel(entry.price);
    }
    const label = item.id === equipped ? 'Equipped' : owned ? 'Equip' : `Unlock · ${coinLabel(item.price)}`;
    this.#action.textContent = this.#busy ? 'Updating…' : label;
    this.#action.disabled = this.#busy || item.id === equipped || short;
    this.#notice.textContent = message ?? (short
      ? `${coinLabel(item.price - balance)} more to unlock.`
      : this.#profile.saved ? '' : 'Progress is saved for this session.');
  }

  async #select() {
    if (this.#busy) return;
    const kind = this.#kind;
    const id = this.#selected;
    this.#busy = true;
    this.#refresh();
    let message;
    try {
      const equipped = await this.#handlers.onChoose(kind, id);
      message = equipped ? undefined : 'Could not equip this item. Check your balance and try again.';
    } catch (error) {
      console.error('[SkyCombat] could not equip item', error);
      message = 'Could not equip this item. Try again.';
    } finally {
      this.#busy = false;
      if (this.#kind === kind && this.#selected === id) this.#refresh(message);
      else this.#refresh();
      if (this.#action.disabled && !this.#element.classList.contains('is-hidden')
          && document.activeElement === document.body) {
        this.#list.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      }
    }
  }

  hide() {
    this.#element.classList.add('is-hidden');
  }

  dispose() {
    this.#element.remove();
  }
}
