import { RecordDetailPage } from "../../record-detail";

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const { id } = await params;
  return <RecordDetailPage id={decodeURIComponent(id)} routeKind="documents" />;
}
