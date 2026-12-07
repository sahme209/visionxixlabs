import "server-only";

/** Admin sign-out wired to the database. */
import { prisma } from "@/lib/db";
import { createWorkspaceSignOutService } from "./workspaceSignOutService";

export const workspaceSignOut = createWorkspaceSignOutService(prisma);
