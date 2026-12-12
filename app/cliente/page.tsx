import type { Metadata } from "next";
import ClientDashboard from "./client-dashboard";
export const metadata: Metadata = { title: "Área do cliente | Mega Engenharia" };
export default function ClientPage() {
  return <ClientDashboard />;
}
