import { inject } from "@angular/core";
import { HttpInterceptorFn } from "@angular/common/http";
import { from, switchMap } from "rxjs";
import { ClerkAuthService } from "./clerk-auth.service";

export const clerkAuthInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(ClerkAuthService);

  if (!request.url.startsWith("/api/")) return next(request);

  return from(auth.getToken()).pipe(
    switchMap((token) => {
      if (!token) return next(request);
      return next(request.clone({
        setHeaders: { Authorization: `Bearer ${token}` }
      }));
    })
  );
};
