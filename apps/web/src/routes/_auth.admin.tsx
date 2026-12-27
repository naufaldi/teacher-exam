import { createFileRoute, Link } from "@tanstack/react-router"
import { Button, PageHeader, Tabs, TabsContent, TabsList, TabsTrigger } from "@teacher-exam/ui"
import {
  AuditPanel,
  ClassesPanel,
  ExamsPanel,
  MaterialsPanel,
  OverviewPanel,
  SessionsPanel,
  TemplatesPanel,
  UsersPanel
} from "../components/admin/admin-panels"

export const Route = createFileRoute("/_auth/admin")({
  component: AdminPage
})

const TABS = [
  ["ringkasan", "Ringkasan"],
  ["guru", "Guru"],
  ["lembar", "Lembar"],
  ["kelas", "Kelas"],
  ["sesi", "Sesi"],
  ["materi", "Materi"],
  ["template", "Template"],
  ["audit", "Audit"]
] as const

function AdminPage() {
  const { user } = Route.useRouteContext() as { user: { id: string; role?: string } }

  if (user.role !== "super_admin") {
    return (
      <main className="mx-auto flex max-w-[var(--container-app)] flex-col items-center px-6 py-24 text-center">
        <h1 className="text-h2 font-bold text-text-primary">Tidak punya akses</h1>
        <p className="mt-2 max-w-md text-body text-text-tertiary">
          Halaman ini hanya untuk super admin. Data guru lain tetap terlindungi.
        </p>
        <Button asChild className="mt-6">
          <Link to="/dashboard">Kembali ke Dashboard</Link>
        </Button>
      </main>
    )
  }

  return (
    <main className="mx-auto max-w-[var(--container-app)] px-4 py-8 sm:px-6">
      <PageHeader
        title="Panel Super Admin"
        subtitle="Kelola data semua guru. Setiap perubahan tercatat di audit, dan penghapusan butuh konfirmasi."
      />
      <Tabs defaultValue="ringkasan">
        <div className="-mx-4 mb-6 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList>
            {TABS.map(([value, label]) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
          </TabsList>
        </div>
        <TabsContent value="ringkasan">
          <OverviewPanel />
        </TabsContent>
        <TabsContent value="guru">
          <UsersPanel currentUserId={user.id} />
        </TabsContent>
        <TabsContent value="lembar">
          <ExamsPanel />
        </TabsContent>
        <TabsContent value="kelas">
          <ClassesPanel />
        </TabsContent>
        <TabsContent value="sesi">
          <SessionsPanel />
        </TabsContent>
        <TabsContent value="materi">
          <MaterialsPanel />
        </TabsContent>
        <TabsContent value="template">
          <TemplatesPanel />
        </TabsContent>
        <TabsContent value="audit">
          <AuditPanel />
        </TabsContent>
      </Tabs>
    </main>
  )
}
