import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// The board needs a session. This is a convenience redirect only: every Convex
// function checks identity and role itself, so data stays protected without it.
const isProtected = createRouteMatcher(["/board(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (isProtected(req)) await auth.protect();
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params
    "/((?!_next|[^?]*\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
