/**
 * The dashboard's slots each have their own loading.tsx, shaped like the
 * section they stream in. This boundary only covers page.tsx (a toast), so
 * it draws nothing: a page-wide skeleton here was repeated once per slot.
 */
export default function DashboardLoading() {
  return null;
}
