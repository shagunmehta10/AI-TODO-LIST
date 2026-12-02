import { CommonModule } from "@angular/common";
import { HttpClient, HttpParams } from "@angular/common/http";
import { Component, Input, OnChanges, OnDestroy, OnInit, SimpleChanges, inject } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { ClerkAuthService } from "./clerk-auth.service";
import { TASKMIND_API_URL } from "./clerk-config";

interface Reminder {
  id: number; title: string; dueAt: string; timezone: string;
  status: "pending" | "processing" | "sent" | "cancelled" | "failed";
}
interface Attachment { id: number; fileName: string; mimeType: string; sizeBytes: number; }
interface Note {
  id: number; title: string; content: string; createdAt: string; updatedAt: string;
  attachments: Attachment[];
}
type AssetCategory = "all" | "pdf" | "images" | "screenshots" | "audio" | "links";
interface NotebookAsset { note: Note; attachment?: Attachment; url?: string; }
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
export class ProductivityComponent implements OnChanges, OnInit, OnDestroy {
  @Input() view: "all" | "reminders" | "notebook" | "none" = "all";
  private readonly http = inject(HttpClient);
  private readonly clerkAuth = inject(ClerkAuthService);
  private readonly apiBaseUrl = TASKMIND_API_URL;
  private api(path: string): string { return `${this.apiBaseUrl}${path}`; }
  private dataLoaded = false;
  reminders: Reminder[] = [];
  notes: Note[] = [];
  reminderTitle = "";
  reminderAt = "";
  noteTitle = "";
  noteContent = "";
  noteQuery = "";
  selectedNoteId: number | null = null;
  selectedAssetCategory: AssetCategory = "all";
  isCreatingNote = false;
  notebookScreen: "library" | "editor" = "library";
  tableRows = 3;
  tableColumns = 3;
  tableData: string[][] = Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => ""));
  selectedFiles: File[] = [];
  reminderSaving = false;
  noteSaving = false;
  message = "";
  error = "";
  pushEnabled = false;
  installPrompt: BeforeInstallPromptEvent | null = null;
  recording = false;
  recordingPreviewUrl = "";
  private mediaRecorder: MediaRecorder | null = null;
  private recordingChunks: BlobPart[] = [];
  private attachmentUrls: Record<number, string> = {};

  get notebookAssets(): NotebookAsset[] {
    const assets: NotebookAsset[] = [];
    for (const note of this.notes) {
      for (const attachment of note.attachments ?? []) {
        const type = attachment.mimeType.toLowerCase();
        const category = type === "application/pdf" ? "pdf"
          : type.startsWith("audio/") ? "audio"
          : type.startsWith("image/") && /screenshot|pasted-screenshot/i.test(attachment.fileName) ? "screenshots"
          : type.startsWith("image/") ? "images" : "all";
        if (this.selectedAssetCategory === "all" || this.selectedAssetCategory === category ||
            (this.selectedAssetCategory === "images" && category === "screenshots")) {
          assets.push({ note, attachment });
        }
      }
      if (this.selectedAssetCategory === "all" || this.selectedAssetCategory === "links") {
        const urls = note.content.match(/https?:\/\/[^\s<]+/g) ?? [];
        for (const url of urls) {
          const cleanUrl = url.replace(/[),.!?;]+$/, "");
          if (cleanUrl) assets.push({ note, url: cleanUrl });
        }
      }
    }
    return assets;
  }

  selectAssetCategory(category: AssetCategory): void {
    this.selectedAssetCategory = category;
  }

  ngOnChanges(changes: SimpleChanges): void {
    // The assistant can create or update notes while this component is mounted
    // but hidden. Refresh when the user opens the corresponding workspace page.
    if (!this.dataLoaded || !changes["view"]) return;
    if (changes["view"].currentValue === "notebook") {
      void this.loadNotes().catch(() => undefined);
    } else if (changes["view"].currentValue === "reminders") {
      this.loadReminders();
    }
  }

  ngOnInit(): void {
    // Wait for Clerk initialization before making protected API requests.
    // The interceptor can only attach a session token after Clerk is ready.
    this.clerkAuth.signedIn$.subscribe((signedIn) => {
      if (signedIn === true && !this.dataLoaded) {
        this.dataLoaded = true;
        this.loadReminders();
        void this.loadNotes().catch(() => undefined);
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
    this.http.get<{ reminders: Reminder[] }>(this.api("/api/reminders")).subscribe({
      next: (result) => this.reminders = result.reminders,
      error: (err) => this.setError(err, "Could not load reminders.")
    });
  }

  addReminder(): void {
    if (!this.reminderTitle.trim() || !this.reminderAt || this.reminderSaving) return;
    const dueAt = new Date(this.reminderAt);
    if (!Number.isFinite(dueAt.getTime()) || dueAt <= new Date()) {
      this.error = "Choose a future date and time.";
      return;
    }
    this.reminderSaving = true;
    this.error = "";
    this.message = "";
    this.http.post<{ reminder: Reminder }>(this.api("/api/reminders"), {
      title: this.reminderTitle.trim(),
      dueAt: dueAt.toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
    }).subscribe({
      next: ({ reminder }) => {
        this.reminders = [...this.reminders, reminder].sort((a,b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
        this.reminderTitle = "";
        this.reminderAt = "";
        this.reminderSaving = false;
        this.message = "Reminder saved successfully.";
        this.error = "";
      },
      error: (err) => { this.reminderSaving = false; this.setError(err, "Could not save reminder."); }
    });
  }

  cancelReminder(item: Reminder): void {
    this.http.patch<{ reminder: Reminder }>(this.api("/api/reminders/" + item.id), { status: "cancelled" }).subscribe({
      next: ({ reminder }) => this.reminders = this.reminders.map((x) => x.id === reminder.id ? reminder : x),
      error: (err) => this.setError(err, "Could not cancel reminder.")
    });
  }

  deleteReminder(item: Reminder): void {
    this.http.delete<{ deleted: boolean }>(this.api("/api/reminders/" + item.id)).subscribe({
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
      const { publicKey } = await this.http.get<{ publicKey: string }>(this.api("/api/push/public-key")).toPromise() as { publicKey: string };
      // Register the app's push service worker before waiting for it to become active.
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: new Uint8Array(this.urlBase64ToBytes(publicKey))
      });
      await this.http.post(this.api("/api/push/subscribe"), subscription.toJSON()).toPromise();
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

  ngOnDestroy(): void {
    for (const url of Object.values(this.attachmentUrls)) URL.revokeObjectURL(url);
    if (this.recordingPreviewUrl) URL.revokeObjectURL(this.recordingPreviewUrl);
    this.mediaRecorder?.stream.getTracks().forEach((track) => track.stop());
  }

  loadNotes(): Promise<void> {
    let params = new HttpParams();
    if (this.noteQuery.trim()) params = params.set("q", this.noteQuery.trim());
    return new Promise((resolve, reject) => {
      this.http.get<{ notes: Note[] }>(this.api("/api/notes"), { params }).subscribe({
        next: (result) => {
          this.notes = result.notes;
          for (const note of result.notes) {
            for (const attachment of note.attachments ?? []) {
              if (attachment.mimeType.startsWith("image/") || attachment.mimeType.startsWith("audio/")) {
                this.loadAttachmentPreview(note, attachment);
              }
            }
          }
          resolve();
        },
        error: (err) => { this.setError(err, "Could not load notebook."); reject(err); }
      });
    });
  }

  searchNotes(): void { void this.loadNotes().catch(() => undefined); }

  noteSummary(content: string, maxLength = 105): string {
    const normalized = (content || "").replace(/\s+/g, " ").trim();
    if (!normalized) return "No text yet";
    return normalized.length > maxLength ? normalized.slice(0, maxLength).trimEnd() + "…" : normalized;
  }

  clearNoteSearch(): void {
    this.noteQuery = "";
    this.searchNotes();
  }

  newNote(): void {
    this.notebookScreen = "editor";
    this.selectedNoteId = null;
    this.noteTitle = "";
    this.noteContent = "";
    this.selectedFiles = [];
    this.isCreatingNote = true;
    this.error = "";
    this.message = "New note ready. Add a title or start writing.";
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLInputElement>(".note-title")?.focus();
      document.querySelector<HTMLElement>(".note-editor")?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }

  editNote(note: Note): void {
    this.notebookScreen = "editor";
    this.isCreatingNote = false;
    this.selectedNoteId = note.id;
    this.noteTitle = note.title;
    this.noteContent = note.content;
    this.selectedFiles = [];
    this.message = "";
    this.error = "";
  }

  backToNotebook(): void {
    if (this.noteSaving) return;
    this.notebookScreen = "library";
    this.error = "";
    this.message = "";
  }

  resizeTable(): void {
    const rows = Math.max(1, Math.min(20, Number(this.tableRows) || 1));
    const columns = Math.max(1, Math.min(10, Number(this.tableColumns) || 1));
    this.tableRows = rows;
    this.tableColumns = columns;
    if (this.tableData.length === rows && this.tableData.every((row) => row.length === columns)) return;
    this.tableData = Array.from({ length: rows }, (_, row) =>
      Array.from({ length: columns }, (_, column) => this.tableData[row]?.[column] ?? ""));
  }

  updateTableCell(rowIndex: number, columnIndex: number, value: string): void {
    if (!Number.isInteger(rowIndex) || !Number.isInteger(columnIndex) ||
        rowIndex < 0 || rowIndex >= this.tableData.length ||
        columnIndex < 0 || columnIndex >= this.tableColumns) return;
    this.tableData = this.tableData.map((row, index) =>
      index === rowIndex ? row.map((cell, column) => column === columnIndex ? value : cell) : row);
  }

  insertTable(): void {
    this.resizeTable();
    const header = "| " + this.tableData[0].map((value, i) => (value.trim() || "Column " + (i + 1)).replace(/\|/g, "\\|")).join(" | ") + " |";
    const divider = "| " + Array.from({ length: this.tableColumns }, () => "---").join(" | ") + " |";
    const body = this.tableData.slice(1).map((row) => "| " + row.map((value) => value.replace(/\|/g, "\\|")).join(" | ") + " |");
    const table = [header, divider, ...body].join("\n");
    this.noteContent = (this.noteContent.trimEnd() ? this.noteContent.trimEnd() + "\n\n" : "") + table + "\n";
    this.message = "Your table has been inserted into the note.";
  }

  onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.addFiles(Array.from(input.files ?? []));
    input.value = "";
  }

  private addFiles(files: File[]): void {
    const allowed = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain|audio\/(webm|ogg|mpeg|mp4|wav|x-wav))$/;
    if (files.some((file) => !allowed.test(file.type.split(";")[0]) || file.size > 5 * 1024 * 1024)) {
      this.error = "Choose PNG, JPEG, GIF, WebP, PDF, text or audio files up to 5 MB each.";
      return;
    }
    const combined = [...this.selectedFiles, ...files];
    if (combined.length > 5) {
      this.error = "A note can have at most five attachments.";
      return;
    }
    if (combined.reduce((total, file) => total + file.size, 0) > 25 * 1024 * 1024) {
      this.error = "Attachments must total 25 MB or less.";
      return;
    }
    this.selectedFiles = combined;
    this.error = "";
    const audio = [...files].reverse().find((file) => file.type.startsWith("audio/"));
    if (audio) {
      if (this.recordingPreviewUrl) URL.revokeObjectURL(this.recordingPreviewUrl);
      this.recordingPreviewUrl = URL.createObjectURL(audio);
    }
  }

  removeSelectedFile(index: number): void {
    this.selectedFiles = this.selectedFiles.filter((_, itemIndex) => itemIndex !== index);
    if (this.selectedFiles.length === 0 && this.recordingPreviewUrl) {
      URL.revokeObjectURL(this.recordingPreviewUrl);
      this.recordingPreviewUrl = "";
    }
  }

  onPaste(event: ClipboardEvent): void {
    const images = Array.from(event.clipboardData?.items ?? [])
      .filter((item) => item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null)
      .map((file, index) => new File([file], "pasted-screenshot-" + Date.now() + "-" + index + ".png", { type: file.type || "image/png" }));
    if (images.length) {
      event.preventDefault();
      this.addFiles(images);
      this.message = "Screenshot pasted. Save the note to keep it.";
    }
  }

  async captureScreenshot(): Promise<void> {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      this.error = "Screen capture is not supported in this browser.";
      return;
    }
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const video = document.createElement("video");
      video.srcObject = stream;
      await video.play();
      await new Promise<void>((resolve) => {
        if (video.videoWidth) resolve();
        else video.onloadedmetadata = () => resolve();
      });
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d")?.drawImage(video, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Could not capture the screenshot.");
      this.addFiles([new File([blob], "screenshot-" + Date.now() + ".png", { type: "image/png" })]);
      this.message = "Screenshot captured. Save the note to keep it.";
    } catch (err) {
      this.setError(err, "Could not capture screenshot.");
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
    }
  }

  async startAudioRecording(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      this.error = "Audio recording is not supported in this browser.";
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]
        .find((type) => MediaRecorder.isTypeSupported(type));
      this.mediaRecorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
      this.recordingChunks = [];
      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data.size) this.recordingChunks.push(event.data);
      };
      this.mediaRecorder.onstop = () => {
        const mimeType = (this.mediaRecorder?.mimeType || "audio/webm").split(";")[0];
        const extension = mimeType.includes("ogg") ? "ogg" : mimeType.includes("mp4") ? "m4a" : "webm";
        const blob = new Blob(this.recordingChunks, { type: mimeType });
        const file = new File([blob], "audio-note-" + Date.now() + "." + extension, { type: mimeType });
        this.addFiles([file]);
        stream.getTracks().forEach((track) => track.stop());
        this.recording = false;
      };
      this.mediaRecorder.start();
      this.recording = true;
      this.error = "";
      this.message = "Recording audio…";
    } catch (err) {
      this.setError(err, "Microphone access was denied or unavailable.");
    }
  }

  stopAudioRecording(): void {
    if (this.mediaRecorder?.state === "recording") this.mediaRecorder.stop();
  }

  isAudio(attachment: Attachment): boolean { return attachment.mimeType.startsWith("audio/"); }
  isImage(attachment: Attachment): boolean { return attachment.mimeType.startsWith("image/"); }
  attachmentUrl(attachment: Attachment): string { return this.attachmentUrls[attachment.id] ?? ""; }

  private loadAttachmentPreview(note: Note, attachment: Attachment): void {
    if (this.attachmentUrls[attachment.id]) return;
    this.http.get(this.api("/api/notes/" + note.id + "/attachments/" + attachment.id), { responseType: "blob" }).subscribe({
      next: (blob) => this.attachmentUrls[attachment.id] = URL.createObjectURL(blob),
      error: () => this.error = "Could not load an attachment preview. You can try downloading it."
    });
  }

  async saveNote(): Promise<void> {
    if (this.noteSaving) return;
    this.noteSaving = true;
    this.error = "";
    try {
      const attachments = await Promise.all(this.selectedFiles.map(async (file) => ({
        fileName: file.name,
        mimeType: file.type,
        dataBase64: await this.fileToBase64(file)
      })));
      if (this.selectedNoteId === null) {
        const result = await this.http.post<{ note: Note }>(this.api("/api/notes"), {
          title: this.noteTitle.trim() || "Untitled note",
          content: this.noteContent,
          attachments
        }).toPromise();
        this.message = "Note saved.";
        this.selectedNoteId = result?.note.id ?? null;
      } else {
        const result = await this.http.patch<{ note: Note }>(this.api("/api/notes/" + this.selectedNoteId), {
          title: this.noteTitle.trim() || "Untitled note",
          content: this.noteContent,
          attachments
        }).toPromise();
        this.message = "Note updated.";
      }
      this.selectedFiles = [];
      this.isCreatingNote = false;
      this.notebookScreen = "library";
      this.message += " Reloading saved copy…";
      try {
        await this.loadNotes();
        this.message = "Saved successfully and reloaded from the database.";
      } catch {
        this.message = "Save request succeeded, but the notebook could not reload. Check your connection before leaving this page.";
      }
    } catch (err) {
      this.setError(err, "Could not save note. Your changes may not have been stored.");
    } finally {
      this.noteSaving = false;
    }
  }

  deleteSelectedNote(): void {
    const note = this.notes.find((item) => item.id === this.selectedNoteId);
    if (note) this.deleteNote(note);
  }

  deleteNote(note: Note): void {
    if (!window.confirm("Delete this note and its attachments?")) return;
    this.http.delete<{ deleted: boolean }>(this.api("/api/notes/" + note.id)).subscribe({
      next: () => {
        this.notes = this.notes.filter((x) => x.id !== note.id);
        if (this.selectedNoteId === note.id) {
          this.selectedNoteId = null;
          this.noteTitle = "";
          this.noteContent = "";
          this.selectedFiles = [];
          this.notebookScreen = "library";
        }
        this.message = "Note deleted.";
      },
      error: (err) => this.setError(err, "Could not delete note.")
    });
  }

  deleteAttachment(note: Note, attachment: Attachment): void {
    if (!window.confirm("Permanently delete " + attachment.fileName + "?")) return;
    this.http.delete<{ deleted: boolean }>(this.api("/api/notes/" + note.id + "/attachments/" + attachment.id)).subscribe({
      next: () => {
        const url = this.attachmentUrls[attachment.id];
        if (url) URL.revokeObjectURL(url);
        delete this.attachmentUrls[attachment.id];
        note.attachments = note.attachments.filter((item) => item.id !== attachment.id);
        this.message = "Attachment deleted.";
      },
      error: (err) => this.setError(err, "Could not delete attachment.")
    });
  }

  openAttachment(note: Note, attachment: Attachment): void {
    const pdfWindow = attachment.mimeType === "application/pdf" ? window.open("about:blank", "_blank") : null;
    this.http.get(this.api("/api/notes/" + note.id + "/attachments/" + attachment.id), { responseType: "blob" }).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        if (attachment.mimeType === "application/pdf" && pdfWindow) {
          pdfWindow.location.href = url;
          window.setTimeout(() => URL.revokeObjectURL(url), 60000);
          return;
        }
        if (pdfWindow) pdfWindow.close();
        const link = document.createElement("a");
        link.href = url;
        link.download = attachment.fileName;
        link.target = attachment.mimeType === "application/pdf" ? "_blank" : "_self";
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      },
      error: (err) => {
        if (pdfWindow) pdfWindow.close();
        this.setError(err, "Could not open attachment.");
      }
    });
  }

  linkifiedContent(value: string): string {
    const escaped = (value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const linked = escaped.replace(/(https?:\/\/[^\s<]+)/g, (url) => {
      const clean = url.replace(/[),.!?;]+$/, "");
      const suffix = url.slice(clean.length);
      return '<a href="' + clean + '" target="_blank" rel="noopener noreferrer">' + clean + '</a>' + suffix;
    });
    const lines = linked.split("\n");
    const output: string[] = [];
    for (let index = 0; index < lines.length;) {
      if (lines[index].trim().startsWith("|") && lines[index].trim().endsWith("|")) {
        const tableLines: string[] = [];
        while (index < lines.length && lines[index].trim().startsWith("|") && lines[index].trim().endsWith("|")) {
          tableLines.push(lines[index++]);
        }
        const rows = tableLines.filter((line) => !/^\|\s*:?-{3,}/.test(line.trim()));
        const cells = rows.map((line) => line.trim().slice(1, -1).split("|").map((cell) => cell.trim()));
        output.push("<table class=\"note-rendered-table\"><tbody>" + cells.map((row, rowIndex) =>
          "<tr>" + row.map((cell) => rowIndex === 0 ? "<th>" + cell + "</th>" : "<td>" + cell + "</td>").join("") + "</tr>"
        ).join("") + "</tbody></table>");
      } else {
        output.push(lines[index++]);
      }
    }
    return output.join("<br>");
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
