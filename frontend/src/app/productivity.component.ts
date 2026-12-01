import { CommonModule } from "@angular/common";
import { HttpClient, HttpParams } from "@angular/common/http";
import { Component, OnInit, inject } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { ClerkAuthService } from "./clerk-auth.service";

interface Reminder {
  id: number; title: string; dueAt: string; timezone: string;
  status: "pending" | "processing" | "sent" | "cancelled" | "failed";
}
interface Attachment { id: number; fileName: string; mimeType: string; sizeBytes: number; }
interface Note {
  id: number; title: string; content: string; createdAt: string; updatedAt: string;
  attachments: Attachment[];
}
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

@Component({
  selector: "app-productivity",
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: "./productivity.component.html",
  styleUrl: "./productivity.component.scss"
})
export class ProductivityComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly clerkAuth = inject(ClerkAuthService);
  private dataLoaded = false;
  reminders: Reminder[] = [];
  notes: Note[] = [];
  reminderTitle = "";
  reminderAt = "";
  noteTitle = "";
  noteContent = "";
  noteQuery = "";
  selectedNoteId: number | null = null;
  selectedFiles: File[] = [];
  busy = false;
  message = "";
  error = "";
  pushEnabled = false;
  installPrompt: BeforeInstallPromptEvent | null = null;

  ngOnInit(): void {
    // Wait for Clerk initialization before making protected API requests.
    // The interceptor can only attach a session token after Clerk is ready.
    this.clerkAuth.signedIn$.subscribe((signedIn) => {
      if (signedIn === true && !this.dataLoaded) {
        this.dataLoaded = true;
        this.loadReminders();
        this.loadNotes();
      } else if (signedIn === false) {
        this.dataLoaded = false;
        this.reminders = [];
        this.notes = [];
      }
    });
    window.addEventListener("beforeinstallprompt", (event: Event) => {
      event.preventDefault();
      this.installPrompt = event as BeforeInstallPromptEvent;
    });
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        this.error = "Installable notifications are unavailable in this browser.";
      });
    }
  }

  loadReminders(): void {
    this.http.get<{ reminders: Reminder[] }>("/api/reminders").subscribe({
      next: (result) => this.reminders = result.reminders,
      error: (err) => this.setError(err, "Could not load reminders.")
    });
  }

  addReminder(): void {
    if (!this.reminderTitle.trim() || !this.reminderAt || this.busy) return;
    const dueAt = new Date(this.reminderAt);
    if (!Number.isFinite(dueAt.getTime()) || dueAt <= new Date()) {
      this.error = "Choose a future date and time.";
      return;
    }
    this.busy = true;
    this.http.post<{ reminder: Reminder }>("/api/reminders", {
      title: this.reminderTitle.trim(),
      dueAt: dueAt.toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
    }).subscribe({
      next: ({ reminder }) => {
        this.reminders = [...this.reminders, reminder].sort((a,b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
        this.reminderTitle = "";
        this.reminderAt = "";
        this.busy = false;
        this.message = "Reminder saved. Enable notifications to receive it when the app is closed.";
        this.error = "";
      },
      error: (err) => { this.busy = false; this.setError(err, "Could not save reminder."); }
    });
  }

  cancelReminder(item: Reminder): void {
    this.http.patch<{ reminder: Reminder }>("/api/reminders/" + item.id, { status: "cancelled" }).subscribe({
      next: ({ reminder }) => this.reminders = this.reminders.map((x) => x.id === reminder.id ? reminder : x),
      error: (err) => this.setError(err, "Could not cancel reminder.")
    });
  }

  deleteReminder(item: Reminder): void {
    this.http.delete<{ deleted: boolean }>("/api/reminders/" + item.id).subscribe({
      next: () => this.reminders = this.reminders.filter((x) => x.id !== item.id),
      error: (err) => this.setError(err, "Could not delete reminder.")
    });
  }

  async enableNotifications(): Promise<void> {
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        throw new Error("This browser does not support web push notifications.");
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Notification permission was not granted.");
      const { publicKey } = await this.http.get<{ publicKey: string }>("/api/push/public-key").toPromise() as { publicKey: string };
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: new Uint8Array(this.urlBase64ToBytes(publicKey))
      });
      await this.http.post("/api/push/subscribe", subscription.toJSON()).toPromise();
      this.pushEnabled = true;
      this.message = "Notifications enabled on this device.";
      this.error = "";
    } catch (err) {
      this.setError(err, "Could not enable notifications. Check browser permission and push configuration.");
    }
  }

  async installApp(): Promise<void> {
    if (!this.installPrompt) return;
    await this.installPrompt.prompt();
    await this.installPrompt.userChoice;
    this.installPrompt = null;
  }

  loadNotes(): void {
    let params = new HttpParams();
    if (this.noteQuery.trim()) params = params.set("q", this.noteQuery.trim());
    this.http.get<{ notes: Note[] }>("/api/notes", { params }).subscribe({
      next: (result) => this.notes = result.notes,
      error: (err) => this.setError(err, "Could not load notebook.")
    });
  }

  searchNotes(): void { this.loadNotes(); }

  newNote(): void {
    this.selectedNoteId = null;
    this.noteTitle = "";
    this.noteContent = "";
    this.selectedFiles = [];
    this.error = "";
  }

  editNote(note: Note): void {
    this.selectedNoteId = note.id;
    this.noteTitle = note.title;
    this.noteContent = note.content;
    this.selectedFiles = [];
    this.error = "";
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    const allowed = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/;
    if (files.some((file) => !allowed.test(file.type) || file.size > 5 * 1024 * 1024)) {
      this.error = "Choose PNG, JPEG, GIF, WebP, PDF or text files up to 5 MB each.";
      input.value = "";
      return;
    }
    const combined = [...this.selectedFiles, ...files].slice(0, 5);
    if (combined.reduce((total, file) => total + file.size, 0) > 25 * 1024 * 1024) {
      this.error = "Attachments must total 25 MB or less.";
      input.value = "";
      return;
    }
    this.selectedFiles = combined;
    input.value = "";
  }

  async saveNote(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    try {
      const attachments = await Promise.all(this.selectedFiles.map(async (file) => ({
        fileName: file.name,
        mimeType: file.type,
        dataBase64: await this.fileToBase64(file)
      })));
      if (this.selectedNoteId === null) {
        const result = await this.http.post<{ note: Note }>("/api/notes", {
          title: this.noteTitle.trim() || "Untitled note",
          content: this.noteContent,
          attachments
        }).toPromise();
        this.message = "Note saved.";
        this.selectedNoteId = result?.note.id ?? null;
      } else {
        const result = await this.http.patch<{ note: Note }>("/api/notes/" + this.selectedNoteId, {
          title: this.noteTitle.trim() || "Untitled note",
          content: this.noteContent,
          attachments
        }).toPromise();
        this.message = "Note updated.";
      }
      this.selectedFiles = [];
      this.loadNotes();
    } catch (err) {
      this.setError(err, "Could not save note.");
    } finally {
      this.busy = false;
    }
  }

  deleteSelectedNote(): void {
    const note = this.notes.find((item) => item.id === this.selectedNoteId);
    if (note) this.deleteNote(note);
  }

  deleteNote(note: Note): void {
    if (!window.confirm("Delete this note and its attachments?")) return;
    this.http.delete<{ deleted: boolean }>("/api/notes/" + note.id).subscribe({
      next: () => {
        this.notes = this.notes.filter((x) => x.id !== note.id);
        if (this.selectedNoteId === note.id) this.newNote();
        this.message = "Note deleted.";
      },
      error: (err) => this.setError(err, "Could not delete note.")
    });
  }

  openAttachment(note: Note, attachment: Attachment): void {
    this.http.get("/api/notes/" + note.id + "/attachments/" + attachment.id, { responseType: "blob" }).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = attachment.fileName;
        link.click();
        URL.revokeObjectURL(url);
      },
      error: (err) => this.setError(err, "Could not download attachment.")
    });
  }

  private fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(new Error("Could not read " + file.name));
      reader.readAsDataURL(file);
    });
  }

  private urlBase64ToBytes(value: string): Uint8Array {
    const padding = "=".repeat((4 - value.length % 4) % 4);
    const raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (char) => char.charCodeAt(0));
  }

  private setError(error: unknown, fallback: string): void {
    const body = (error as { error?: { error?: string } })?.error;
    this.error = body?.error || (error instanceof Error ? error.message : fallback);
    this.message = "";
  }
}
