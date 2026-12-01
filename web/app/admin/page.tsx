import AppShell from "../../shell/AppShell";
import { AdminConsole } from "./_components/AdminConsole";

export const metadata = { title: "Admin · UpTo" };

/** In the app shell, so an admin moves between the console and the student screens in one click. */
export default function AdminPage() {
  return (
    <AppShell>
      <AdminConsole />
    </AppShell>
  );
}
