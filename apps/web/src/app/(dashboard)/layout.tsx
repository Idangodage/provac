import { redirect } from "next/navigation";

import { WorkspaceShell } from "@/components/navigation/WorkspaceShell";
import { auth } from "@/lib/auth";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  return <WorkspaceShell user={{ name: session.user.name, email: session.user.email }}>{children}</WorkspaceShell>;
}
