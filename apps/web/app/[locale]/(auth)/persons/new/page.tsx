import { Suspense } from 'react';
import { PersonForm } from '@/components/person-form';
import { PagePadding } from '@/components/page-padding';
import { requirePagePermission } from '@/lib/auth/page-guard';

async function NewPersonContent() {
  // Editors+ can create persons; viewer/admin-without-create get redirected.
  await requirePagePermission('person:create');
  return (
    <PagePadding>
      {/* pb-28 keeps the last field clear of the pinned phone action bar. */}
      <div className="mx-auto max-w-2xl pt-2 pb-28 md:py-8">
        <PersonForm />
      </div>
    </PagePadding>
  );
}

export default function NewPersonPage() {
  return (
    <Suspense fallback={null}>
      <NewPersonContent />
    </Suspense>
  );
}
