import DashboardLayout from '@/app/components/layout/DashboardLayout';
import RJWorkspace from '@/app/components/radio-hosts/RJWorkspace';
export default function RJDashboard(){return <DashboardLayout><div className="p-4 md:p-8"><h1 className="text-2xl font-bold mb-6">Ahl-e-Sada-e-Aalam | RJ Dashboard</h1><RJWorkspace dashboard/></div></DashboardLayout>;}
