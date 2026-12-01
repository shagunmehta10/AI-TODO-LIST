import { CommonModule } from "@angular/common";
import { AfterViewChecked, ChangeDetectorRef, Component, ElementRef, OnInit, ViewChild, inject } from "@angular/core";
import { ClerkAuthService } from "./clerk-auth.service";
import { FormsModule } from "@angular/forms";
import { HttpErrorResponse } from "@angular/common/http";
import { Task } from "./task.model";
import { ProductivityComponent } from "./productivity.component";
import { ExpensesComponent } from "./expenses.component";
import { AssistantMessage, GeneratedPlan, PlannedTask, TaskService } from "./task.service";

type WorkspacePage = "overview" | "tasks" | "assistant" | "reminders" | "notebook" | "expenses";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [CommonModule, FormsModule, ProductivityComponent, ExpensesComponent],
  templateUrl: "./app.component.html",
  styleUrl: "./app.component.scss"
})
export class AppComponent implements OnInit, AfterViewChecked {
  private readonly taskService = inject(TaskService);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly clerkAuth = inject(ClerkAuthService);

  @ViewChild("signInMount") private signInMount?: ElementRef<HTMLDivElement>;
  @ViewChild("userButtonMount") private userButtonMount?: ElementRef<HTMLDivElement>;
  signedIn: boolean | null = null;
  activePage: WorkspacePage = "overview";
  get activePageTitle(): string {
    return ({ overview: "Overview", tasks: "My tasks", assistant: "AI assistant", reminders: "Reminders", notebook: "Notebook", expenses: "Expenses" } as const)[this.activePage];
  }

  setPage(page: WorkspacePage): void {
    this.activePage = page;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  authError = "";
  private signInMounted = false;
  private userButtonMounted = false;

  readonly today = new Date();
  tasks: Task[] = [];
  newTask = "";
  searchQuery = "";
  loading = true;
  saving = false;
  deletingId: number | null = null;
  updatingCompletionId: number | null = null;
  errorMessage = "";
  successMessage = "";
  assistantGoal = "";
  durationDays = 10;
  provider: "gemini" | "openai" = "gemini";
  planning = false;
  approving = false;
  plan: GeneratedPlan | null = null;
  planError = "";
  planSuccess = "";
  assistantMessages: AssistantMessage[] = [];
  assistantInput = "";
  assistantSending = false;
  assistantChatError = "";

  get completedCount(): number { return this.tasks.filter((task) => task.completed).length; }

  get remainingCount(): number { return this.tasks.filter((task) => !task.completed).length; }

  get completionPercent(): number { return this.tasks.length ? Math.round((this.completedCount / this.tasks.length) * 100) : 0; }

  get greeting(): string {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  }

  ngOnInit(): void {
    this.clerkAuth.signedIn$.subscribe((value) => {
      this.signedIn = value;
      if (value === true) {
        this.signInMounted = false;
        this.loadTasks();
      } else {
        this.userButtonMounted = false;
      }
      this.changeDetector.markForCheck();
    });
    this.clerkAuth.initialize().catch((error: unknown) => {
      this.authError = error instanceof Error ? error.message : "Clerk authentication could not start.";
      this.changeDetector.markForCheck();
    });
  }

  ngAfterViewChecked(): void {
    if (this.signedIn === false && this.signInMount && !this.signInMounted) {
      this.clerkAuth.mountSignIn(this.signInMount.nativeElement);
      this.signInMounted = true;
    }
    if (this.signedIn === true && this.userButtonMount && !this.userButtonMounted) {
      this.clerkAuth.mountUserButton(this.userButtonMount.nativeElement);
      this.userButtonMounted = true;
    }
  }

  loadTasks(): void {
    this.loading = true;
    this.errorMessage = "";
    this.taskService.list().subscribe({
      next: (tasks) => {
        this.tasks = tasks;
        this.loading = false;
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => this.handleError(error, "We couldn't load your tasks.")
    });
  }

  addTask(): void {
    const todo = this.newTask.trim();
    if (!todo || this.saving) return;
    this.saving = true;
    this.errorMessage = "";
    this.successMessage = "";
    this.taskService.create(todo).subscribe({
      next: (task) => {
        this.tasks = [{ ...task, completed: task.completed ?? false }, ...this.tasks];
        this.newTask = "";
        this.saving = false;
        this.successMessage = "Task added to your list.";
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.saving = false;
        this.handleError(error, "We couldn't add that task.");
      }
    });
  }

  searchTasks(): void {
    const query = this.searchQuery.trim();
    if (!query) { this.loadTasks(); return; }
    this.loading = true;
    this.errorMessage = "";
    this.taskService.search(query).subscribe({
      next: (tasks) => {
        this.tasks = tasks;
        this.loading = false;
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => this.handleError(error, "Search is temporarily unavailable.")
    });
  }

  clearSearch(): void { this.searchQuery = ""; this.loadTasks(); }

  toggleTaskCompletion(task: Task): void {
    if (this.updatingCompletionId !== null) return;
    const completed = !task.completed;
    this.updatingCompletionId = task.id;
    this.errorMessage = "";
    this.successMessage = "";
    this.taskService.setCompletion(task.id, completed).subscribe({
      next: (updated) => {
        this.tasks = this.tasks.map((item) => item.id === task.id ? { ...item, ...updated } : item);
        this.updatingCompletionId = null;
        this.successMessage = completed ? "Task completed. Nice work!" : "Task moved back to your active list.";
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.updatingCompletionId = null;
        this.handleError(error, "We couldn't update that task.");
      }
    });
  }

  deleteTask(task: Task): void {
    const confirmed = window.confirm(`Delete "${task.todo}"?`);
    if (!confirmed || this.deletingId !== null) return;
    this.deletingId = task.id;
    this.errorMessage = "";
    this.successMessage = "";
    this.taskService.remove(task.id).subscribe({
      next: () => {
        this.tasks = this.tasks.filter((item) => item.id !== task.id);
        this.deletingId = null;
        this.successMessage = "Task deleted.";
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.deletingId = null;
        this.handleError(error, "We couldn't delete that task.");
      }
    });
  }

  sendAssistantMessage(): void {
    const message = this.assistantInput.trim();
    if (!message || this.assistantSending) return;
    const previousHistory = this.assistantMessages.slice(-8);
    this.assistantMessages = [...this.assistantMessages, { role: "user", text: message }];
    this.assistantInput = "";
    this.assistantSending = true;
    this.assistantChatError = "";
    this.taskService.sendAssistantMessage(message, previousHistory).subscribe({
      next: (result) => {
        this.assistantMessages = [...this.assistantMessages, { role: "model", text: result.reply }];
        this.assistantSending = false;
        this.loadTasks();
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.assistantSending = false;
        this.assistantChatError = this.errorText(error, "The assistant could not complete that request.");
        this.changeDetector.markForCheck();
      }
    });
  }

  clearAssistantChat(): void {
    this.assistantMessages = [];
    this.assistantChatError = "";
  }

  generatePlan(): void {
    const goal = this.assistantGoal.trim();
    if (goal.length < 8 || this.planning) return;
    this.planning = true;
    this.planError = "";
    this.planSuccess = "";
    this.plan = null;
    this.taskService.generatePlan(goal, Number(this.durationDays), this.provider).subscribe({
      next: (plan) => {
        this.plan = plan;
        this.planning = false;
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.planning = false;
        this.planError = this.errorText(error, "We couldn't create a plan. Check your AI provider settings.");
        this.changeDetector.markForCheck();
      }
    });
  }

  approvePlan(): void {
    if (!this.plan || this.approving) return;
    this.approving = true;
    this.planError = "";
    this.planSuccess = "";
    this.taskService.approvePlan(this.plan.tasks).subscribe({
      next: (result) => {
        this.tasks = [...result.tasks, ...this.tasks];
        this.approving = false;
        this.planSuccess = `${result.count} tasks added to your workspace.`;
        this.plan = null;
        this.assistantGoal = "";
        this.changeDetector.markForCheck();
      },
      error: (error: unknown) => {
        this.approving = false;
        this.planError = this.errorText(error, "We couldn't save the approved plan.");
        this.changeDetector.markForCheck();
      }
    });
  }

  discardPlan(): void {
    this.plan = null;
    this.planError = "";
    this.planSuccess = "Plan discarded. No tasks were added.";
  }

  trackTask(_index: number, task: Task): number { return task.id; }

  private errorText(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      const response = error.error as { error?: string } | null;
      return response?.error || fallback;
    }
    return fallback;
  }

  private handleError(error: unknown, fallback: string): void {
    this.loading = false;
    this.errorMessage = this.errorText(error, fallback);
    this.changeDetector.markForCheck();
  }
}
