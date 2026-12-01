import { bootstrapApplication } from "@angular/platform-browser";
import { provideHttpClient, withInterceptors } from "@angular/common/http";
import { AppComponent } from "./app/app.component";
import { clerkAuthInterceptor } from "./app/clerk-auth.interceptor";

bootstrapApplication(AppComponent, {
  providers: [provideHttpClient(withInterceptors([clerkAuthInterceptor]))]
}).catch((error: unknown) => console.error("TaskMind failed to start:", error));
