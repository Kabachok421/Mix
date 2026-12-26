import React from 'react';
import { UserProfile } from '../types';
import { cn } from '../lib/utils';
import { NameSpoiler } from './NameSpoiler';

interface UserNameProps {
  user?: UserProfile | null;
  fallback?: string;
  className?: string;
}

export function UserName({ user, fallback = 'Anonymous', className }: UserNameProps) {
  if (!user) {
    return <span className={className}>{fallback}</span>;
  }

  if (user.hideName) {
    if (user.customName && user.customName.trim().length > 0) {
      return <span className={className}>{user.customName}</span>;
    }
    
    // Настоящее имя не выводится вовсе: вместо него мерцающие частицы, как спойлер в Telegram
    return <NameSpoiler className={className} />;
  }

  return <span className={className}>{user.displayName || fallback}</span>;
}
