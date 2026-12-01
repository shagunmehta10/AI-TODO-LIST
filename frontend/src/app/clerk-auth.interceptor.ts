import { inject } from "@angular/core";
import { HttpInterceptorFn } from "@angular/common/http";
import { from, switchMap } from "rxjs";
import { ClerkAuthService } from "./clerk-auth.service";
import { TASKMIND_API_URL } from "./clerk-config";

export const clerkAuthInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(ClerkAuthService);

  const isApiRequest = request.url.startsWith("/api/") ||
    (TASKMIND_API_URL !== "" && request.url.startsWith(`${TASKMIND_API_URL}/api/`));
  if (!isApiRequest) return next(request);

  // Never send a protected API request until Clerk has completed initialization.
  // This prevents requests from racing the asynchronous browser SDK startup.
  return from(auth.initialize()).pipe(
    switchMap(() => from(auth.getToken())),
    switchMap((token) => {
      if (!token) return next(request);
      return next(request.clone({
        setHeaders: { Authorization: `Bearer ${token}` }
      }));
    })
  );
};
