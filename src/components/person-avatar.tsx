import { avatarInitials } from '@/lib/profile-validation';

// Decorative: the person's name is always written next to it.
export function PersonAvatar({ name, url }: { name: string; url?: string | null }) {
  return url ? (
    <img className="avatar person-avatar" src={url} alt="" />
  ) : (
    <span className="avatar person-avatar" aria-hidden="true">
      {avatarInitials(name)}
    </span>
  );
}
