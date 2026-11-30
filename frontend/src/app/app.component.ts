import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, OnInit, inject } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { HttpErrorResponse } from "@angular/common/http";
import { Task } from "./task.model";
import { TaskService } from "./task.service";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: "./app.component.html",
  styleUrl: "./app.component.scss"
})
export class AppComponent implements OnInit {
  private readonly taskService = inject(TaskService);
  private readonly changeDetector = inject(ChangeDetectorRef);

  readonly today = new Date();
  tasks: Task[] = [];
  newTask = "";
  searchQuery = "";
  loading = true;
  saving = false;
  deletingId: number | null = null;
  errorMessage = "";
  successMessage = "";

  get completedCount(): number {
    return 0;
  }

  get greeting(): string {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
  }

  ngOnInit(): void {
    this.loadTasks();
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
        this.tasks = [task, ...this.tasks];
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
    if (!query) {
      this.loadTasks();
      return;
    }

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

  clearSearch(): void {
    this.searchQuery = "";
    this.loadTasks();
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

  trackTask(_index: number, task: Task): number {
    return task.id;
  }

  private handleError(error: unknown, fallback: string): void {
    this.loading = false;
    const response = error instanceof HttpErrorResponse ? error.error as { error?: string } : null;
    this.errorMessage = response?.error || fallback;
    this.changeDetector.markForCheck();
  }
}
