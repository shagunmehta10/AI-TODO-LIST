import { Injectable, NgZone } from "@angular/core";
import { BehaviorSubject } from "rxjs";
import { CLERK_PUBLISHABLE_KEY } from "./clerk-config";

interface ClerkSession {
  getToken(): Promise<string | null>;
}

interface ClerkBrowser {
  load(options?: unknown): Promise<void>;
  isSignedIn: boolean;
  session: ClerkSession | null;
  addListener(listener: () => void): void;
  mountSignIn(node: HTMLDivElement): void;
  unmountSignIn(node: HTMLDivElement): void;
  mountUserButton(node: HTMLDivElement): void;
  unmountUserButton(node: HTMLDivElement): void;
}

declare global {
  interface Window {
    Clerk?: ClerkBrowser;
    __internal_ClerkUICtor?: unknown;
  }
}

@Injectable({ providedIn: "root" })
export class ClerkAuthService {
  readonly signedIn$ = new BehaviorSubject<boolean | null>(null);
  private clerk: ClerkBrowser | null = null;
  private initialization: Promise<void> | null = null;

  constructor(private readonly zone: NgZone) {}

  initialize(): Promise<void> {
    if (!this.initialization) this.initialization = this.initializeClerk();
    return this.initialization;
  }

  get isSignedIn(): boolean {
    return this.clerk?.isSignedIn ?? false;
  }

  async getToken(): Promise<string | null> {
    if (!this.clerk?.isSignedIn || !this.clerk.session) return null;
    return this.clerk.session.getToken();
  }

  mountSignIn(node: HTMLDivElement): void {
    this.clerk?.mountSignIn(node);
  }

  unmountSignIn(node: HTMLDivElement): void {
    this.clerk?.unmountSignIn(node);
  }

  mountUserButton(node: HTMLDivElement): void {
    this.clerk?.mountUserButton(node);
  }

  unmountUserButton(node: HTMLDivElement): void {
    this.clerk?.unmountUserButton(node);
  }

  private async initializeClerk(): Promise<void> {
    if (!CLERK_PUBLISHABLE_KEY) {
      throw new Error("Clerk is not configured for this deployment. Add CLERK_PUBLISHABLE_KEY to the Vercel Preview environment.");
    }

    const encodedDomain = CLERK_PUBLISHABLE_KEY.split("_")[2];
    if (!encodedDomain) throw new Error("The Clerk publishable key is invalid.");

    let clerkDomain: string;
    try {
      clerkDomain = atob(encodedDomain).replace(/\$$/, "");
    } catch {
      throw new Error("The Clerk publishable key could not be decoded.");
    }

    await this.loadScript(`https://${clerkDomain}/npm/@clerk/ui@1/dist/ui.browser.js`);
    await this.loadScript(`https://${clerkDomain}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`, CLERK_PUBLISHABLE_KEY);

    if (!window.Clerk) throw new Error("ClerkJS did not initialize. Check the Clerk domain and publishable key.");
    await window.Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });

    this.clerk = window.Clerk;
    this.publishSignedInState();
    this.clerk.addListener(() => this.zone.run(() => this.publishSignedInState()));
  }

  private publishSignedInState(): void {
    this.signedIn$.next(this.clerk?.isSignedIn ?? false);
  }

  private loadScript(src: string, publishableKey?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
      if (existing?.dataset["loaded"] === "true") {
        resolve();
        return;
      }

      const script = existing ?? document.createElement("script");
      script.src = src;
      script.async = false;
      script.crossOrigin = "anonymous";
      if (publishableKey) script.dataset["clerkPublishableKey"] = publishableKey;

      script.onload = () => {
        script.dataset["loaded"] = "true";
        resolve();
      };
      script.onerror = () => reject(new Error("Unable to load the Clerk authentication script."));
      if (!existing) document.head.appendChild(script);
    });
  }
}
