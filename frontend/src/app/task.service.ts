import { Injectable, inject } from "@angular/core";
import { HttpClient, HttpParams } from "@angular/common/http";
import { Observable, map } from "rxjs";
import { Task } from "./task.model";
import { TASKMIND_API_URL } from "./clerk-config";

interface TaskListResponse { tasks: Task[]; }
interface TaskResponse { task: Task; }
export interface PlannedTask {
  title: string;
  day: number;
  priority: "high" | "medium" | "low";
  estimatedMinutes: number;
  reason: string;
}
export interface GeneratedPlan {
  provider: "gemini" | "openai";
  summary: string;
  tasks: PlannedTask[];
  agentWorkflow?: { agents: string[]; attempts: number; retrievedContextCount: number; status: string };
}
interface PlanResponse { plan: GeneratedPlan; }
interface ApprovedTasksResponse { tasks: Task[]; count: number; }
export interface AssistantMessage { role: "user" | "model"; text: string; }
export interface AssistantResponse { reply: string; actions: Array<{ tool: string; success: boolean; error?: string }>; }

@Injectable({ providedIn: "root" })
export class TaskService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${TASKMIND_API_URL}/api/tasks`;

  list(): Observable<Task[]> {
    return this.http.get<TaskListResponse>(this.apiUrl).pipe(map((response) => response.tasks));
  }
  search(query: string): Observable<Task[]> {
    const params = new HttpParams().set("q", query);
    return this.http.get<TaskListResponse>(`${this.apiUrl}/search`, { params })
      .pipe(map((response) => response.tasks));
  }
  create(todo: string): Observable<Task> {
    return this.http.post<TaskResponse>(this.apiUrl, { todo }).pipe(map((response) => response.task));
  }
  setCompletion(id: number, completed: boolean): Observable<Task> {
    return this.http.patch<TaskResponse>(`${this.apiUrl}/${id}`, { completed })
      .pipe(map((response) => response.task));
  }
  remove(id: number): Observable<Task> {
    return this.http.delete<TaskResponse>(`${this.apiUrl}/${id}`).pipe(map((response) => response.task));
  }
  sendAssistantMessage(message: string, history: AssistantMessage[]): Observable<AssistantResponse> {
    return this.http.post<AssistantResponse>(TASKMIND_API_URL + "/api/ai/assistant", { message, history });
  }
  generatePlan(goal: string, durationDays: number, provider: "gemini" | "openai"): Observable<GeneratedPlan> {
    return this.http.post<PlanResponse>(`${TASKMIND_API_URL}/api/ai/plan`, { goal, durationDays, provider })
      .pipe(map((response) => response.plan));
  }
  approvePlan(tasks: PlannedTask[]): Observable<ApprovedTasksResponse> {
    return this.http.post<ApprovedTasksResponse>(`${TASKMIND_API_URL}/api/ai/plan/approve`, {
      tasks: tasks.map(({ title, day, priority, estimatedMinutes }) => ({ title, day, priority, estimatedMinutes }))
    });
  }
}
