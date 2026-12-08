import { PageHeader } from '@/components/ui/page-header';
import Link from 'next/link';
import { i18n } from '@/lib/i18n/server';
import { requireUser } from '@/lib/data';
import { homeAction } from '@/app/actions';
import { ActionForm } from '@/components/action-form';
import { Feedback } from '@/components/ui/feedback';

type InvitationPreview = { home_id: string; home_name: string; already_member: boolean };

export default async function Join({
  searchParams,
}: {
  searchParams: Promise<{ code?: string | string[] }>;
}) {
  const { t } = await i18n();
  const { code: rawCode } = await searchParams;
  const raw = typeof rawCode === 'string' ? rawCode.trim() : '';
  // PA 4330: accept the bare code or a pasted invitation link (/invite/<code>).
  const code = (raw.match(/(?:^|[/=])([a-f0-9]{32})(?=$|[/?#&])/i)?.[1] ?? raw).toLowerCase();
  const wellFormed = /^[a-f0-9]{32}$/.test(code);
  let preview: InvitationPreview | undefined;
  let readError = false;
  if (wellFormed) {
    const { db } = await requireUser();
    const { data, error } = await db.rpc('preview_invitation', { invite_code: code });
    readError = Boolean(error);
    if (!error) preview = data?.[0];
  }
  return (
    <div className="narrow">
      <Link href="/homes" className="back-link">
        ← {t.homes}
      </Link>
      <PageHeader title={t.joinHome} description={t.joinBody} />
      <section className="panel">
        {preview ? (
          <>
            <p>
              {preview.already_member ? t.invitationAlreadyMember : t.invitationPreview}{' '}
              <strong>{preview.home_name}</strong>
            </p>
            {preview.already_member ? (
              <Link className="button" href={`/homes/${preview.home_id}`}>
                {t.openHome}
              </Link>
            ) : (
              <ActionForm
                action={homeAction.bind(null, 'join')}
                label={t.join}
                pendingLabel={t.saving}
              >
                <input type="hidden" name="code" value={code} />
              </ActionForm>
            )}
            <Link className="back-link" href="/homes">
              {t.cancel}
            </Link>
          </>
        ) : (
          <form action="/homes/join" method="get" className="form">
            {/* Validation happens here, with our own translated messages, instead of the
                browser's generic pattern bubble. */}
            {rawCode !== undefined && (
              <div id="join-code-error">
                <Feedback kind="error">
                  {readError
                    ? t.requestError
                    : typeof rawCode === 'string' && !raw
                      ? t.invitationEmpty
                      : typeof rawCode === 'string' && !wellFormed
                        ? t.invitationFormat
                        : t.invalidInvitation}
                </Feedback>
              </div>
            )}
            <label>
              {t.code}
              <input
                name="code"
                defaultValue={raw}
                maxLength={300}
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={rawCode !== undefined || undefined}
                aria-describedby={rawCode !== undefined ? 'join-code-error' : undefined}
              />
            </label>
            <button type="submit" className="button">
              {t.checkInvitation}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
