export class PilotCard {
  #element;
  #face;
  #fallback;
  #name;
  #account;
  #signIn;
  #signedIn = false;

  constructor(platform) {
    this.#element = document.createElement('aside');
    this.#element.className = 'pilot-card';
    this.#element.setAttribute('aria-label', 'start.ng pilot');
    this.#element.innerHTML = `
      <span class="pilot-avatar">
        <img alt="" hidden>
        <span aria-hidden="true">G</span>
      </span>
      <span class="pilot-details">
        <strong data-pilot-name>Guest</strong>
        <span data-pilot-account hidden></span>
      </span>
      <a class="pilot-signin" data-action="sign-in">${platform.hosted ? 'Sign in' : 'Play on start.ng'}</a>
    `;
    this.#face = this.#element.querySelector('img');
    this.#fallback = this.#element.querySelector('.pilot-avatar span');
    this.#name = this.#element.querySelector('[data-pilot-name]');
    this.#account = this.#element.querySelector('[data-pilot-account]');
    this.#signIn = this.#element.querySelector('[data-action="sign-in"]');
    this.#signIn.href = platform.signInUrl;
    this.#face.addEventListener('load', () => {
      this.#face.hidden = false;
      this.#fallback.hidden = true;
    });
    this.#face.addEventListener('error', () => this.#showFallback());
  }

  mount(parent, inFlight = false) {
    this.#element.classList.toggle('pilot-in-flight', inFlight);
    this.#signIn.hidden = inFlight || this.#signedIn;
    if (parent && this.#element.parentElement !== parent) parent.append(this.#element);
    else if (!parent) this.#element.remove();
  }

  setPlayer(player) {
    const pilot = player?.user ?? player?.guest;
    this.#signedIn = Boolean(player?.user);
    this.#name.textContent = pilot?.name ?? 'Guest';
    const account = player?.user?.account;
    this.#account.hidden = !account;
    this.#account.textContent = account ? `@${account.replace(/^@/, '')}` : '';
    this.#fallback.textContent = (pilot?.name ?? 'Guest').slice(0, 1).toUpperCase();
    if (this.#face.getAttribute('src') !== (pilot?.face ?? null)) {
      this.#showFallback();
      if (pilot?.face) this.#face.src = pilot.face;
      else this.#face.removeAttribute('src');
    }
    this.#signIn.hidden = this.#signedIn || this.#element.classList.contains('pilot-in-flight');
  }

  #showFallback() {
    this.#face.hidden = true;
    this.#fallback.hidden = false;
  }

  dispose() {
    this.#element.remove();
  }
}
