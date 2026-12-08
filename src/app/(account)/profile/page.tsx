import { PageHeader } from '@/components/ui/page-header';
import Link from 'next/link';
import { Bell, ChevronRight, Download, House, Languages, ShieldCheck } from 'lucide-react';
import { Logout } from '@/components/logout';
import { SectionDisclosure } from '@/components/section-disclosure';
import { getMemberships } from '@/features/profile/memberships';
import { profileMessages } from '@/features/profile/messages';
import { RoomForm } from '@/features/profile/room-form';
import { getProfile, signedImage, requireUser } from '@/lib/data';
import { i18n } from '@/lib/i18n/server';
import { avatarInitials } from '@/lib/profile-validation';
import { ProfileForm } from './profile-form';
import { AccountLink } from '@/components/account-navigation';

const homeInPath =
  /^\/homes\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i;

export default async function Profile({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const [profile, { user }, prefs, { rows, roomsEnabled }, query] = await Promise.all([
    getProfile(),
    requireUser(),
    i18n(),
    getMemberships(),
    searchParams,
  ]);
  const { t, locale } = prefs;
  const p = profileMessages(locale);
  const image = await signedImage('avatars', profile.avatar_path);
  const returnTo = typeof query.returnTo === 'string' ? query.returnTo : '';
  const activeId = homeInPath.exec(returnTo)?.[1]?.toLowerCase();
  // The home the profile was opened from goes first; otherwise every active home is listed.
  const homes = [...rows].sort(
    (a, b) => Number(b.home_id === activeId) - Number(a.home_id === activeId),
  );
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long' });
  return (
    <div className="narrow stack">
      <PageHeader title={t.personal} description={t.profileBody} />
      <section className="panel profile-card" aria-labelledby="profile-identity">
        <div className="profile-card-head">
          {image ? (
            <img className="avatar profile-card-avatar" src={image} alt="" width={64} height={64} />
          ) : (
            <span className="avatar profile-card-avatar" aria-hidden="true">
              {avatarInitials(profile.name)}
            </span>
          )}
          <div className="profile-card-id">
            <h2 id="profile-identity">{profile.name}</h2>
            <p className="muted">{user.email}</p>
          </div>
        </div>
        <h3 className="profile-card-section">{homes.length > 1 ? p.yourHomes : p.yourHome}</h3>
        {homes.length === 0 ? (
          <p className="muted">{p.noHomes}</p>
        ) : (
          <ul className="profile-homes">
            {homes.map((home) => (
              <li key={home.home_id} className="profile-home">
                <div className="profile-home-title">
                  <House size={18} aria-hidden="true" />
                  <strong>{home.home_name}</strong>
                  {home.home_id === activeId && homes.length > 1 && (
                    <span className="badge">{p.currentHome}</span>
                  )}
                </div>
                <dl className="profile-facts">
                  <div>
                    <dt>{p.role}</dt>
                    <dd>
                      {p.member}
                      <small>{p.memberHint}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>{p.room}</dt>
                    <dd>{roomsEnabled ? home.room || p.roomEmpty : p.roomPending}</dd>
                  </div>
                  <div>
                    <dt>{p.memberSince}</dt>
                    <dd>
                      <time dateTime={home.joined_at}>{date.format(new Date(home.joined_at))}</time>
                    </dd>
                  </div>
                </dl>
                {roomsEnabled && (
                  <SectionDisclosure title={p.roomEdit} id={`room-${home.home_id}`}>
                    <RoomForm
                      homeId={home.home_id}
                      room={home.room}
                      labels={{
                        field: p.roomField,
                        placeholder: p.roomPlaceholder,
                        hint: p.roomHint,
                        save: p.roomSave,
                        saving: t.saving,
                      }}
                    />
                  </SectionDisclosure>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <nav className="panel profile-settings" aria-labelledby="profile-settings-title">
        <h2 id="profile-settings-title">{p.settings}</h2>
        <ul>
          <li>
            <AccountLink href="/notifications/preferences" className="profile-setting">
              <Bell size={20} aria-hidden="true" />
              <span>
                <strong>{p.notifications}</strong>
                <small>{p.notificationsHint}</small>
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </AccountLink>
          </li>
          <li>
            <a href="#profile-language" className="profile-setting">
              <Languages size={20} aria-hidden="true" />
              <span>
                <strong>{p.language}</strong>
                <small>{locale === 'en' ? t.english : t.spanish}</small>
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </a>
          </li>
          <li>
            <a href="#privacy" className="profile-setting">
              <ShieldCheck size={20} aria-hidden="true" />
              <span>
                <strong>{p.privacy}</strong>
                <small>{p.privacyHint}</small>
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </a>
          </li>
          <li>
            <Link href="/homes" className="profile-setting">
              <House size={20} aria-hidden="true" />
              <span>
                <strong>{t.homes}</strong>
                <small>{p.homesHint}</small>
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </Link>
          </li>
          <li className="profile-setting-logout">
            <Logout label={t.logout} pendingLabel={t.saving} errorLabel={t.requestError} />
          </li>
        </ul>
      </nav>
      <section className="panel" aria-labelledby="profile-edit-title">
        <h2 id="profile-edit-title" className="profile-panel-title">
          {p.editProfile}
        </h2>
        <ProfileForm
          name={profile.name}
          email={user.email ?? ''}
          image={image}
          hasImage={!!profile.avatar_path}
          {...prefs}
        />
      </section>
      <section id="privacy" className="panel profile-privacy" aria-labelledby="privacy-title">
        <h2 id="privacy-title" className="profile-panel-title">
          <ShieldCheck size={20} aria-hidden="true" />
          {p.privacy}
        </h2>
        <ul>
          {p.privacyItems.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <div className="stack profile-download">
          <a className="button secondary" href="/profile/data" download>
            <Download size={18} aria-hidden="true" />
            {p.download}
          </a>
          <small className="muted">{p.downloadHint}</small>
        </div>
      </section>
    </div>
  );
}
