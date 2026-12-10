import { SHARED_TOKENS } from '../tokens/shared';
import type { ThemeDefinition } from './types';

export const classicLight: ThemeDefinition = {
  meta: {
    id: 'classic-light',
    name: '经典浅色',
    description: '原生默认浅色主题，中性灰白',
    appearance: 'light',
    preview: ['#F5F5F5', '#000000', '#595959', '#595959'],
  },
  tokens: {
    ...SHARED_TOKENS,
    'primary':            '#000000',
    'primary-foreground': '#ffffff',
    'primary-hover':      '#262626',
    'primary-muted':      'rgba(13,13,13,0.10)',
    'action':             '#262626',
    'action-foreground':  '#FFFFFF',
    'action-hover':       '#333333',
    'accent':             '#000000',
    'accent-foreground':  '#ffffff',
    // Neutral grays with no blue cast: a pure white canvas framed by a light
    // gray shell, soft near-black text, and alpha borders that read the same
    // on both surfaces.
    'background':         '#FFFFFF',
    'foreground':         '#262626',
    'surface':            '#FFFFFF',
    'surface-foreground': '#262626',
    'surface-raised':     '#F5F5F5',
    'surface-overlay':    'rgba(245,245,245,0.92)',
    // The canvas is white, so the user bubble needs its own fill instead of
    // the surface color it uses in themes with a tinted canvas.
    'chat-user':          '#F4F4F4',
    'chat-user-foreground': '#262626',
    'chat-bot':           '#F5F5F5',
    'chat-bot-foreground': '#262626',
    'text-primary':       '#262626',
    'text-secondary':     '#595959',
    'text-muted':         '#A3A3A3',
    'border':             'rgba(0,0,0,0.06)',
    'border-subtle':      'rgba(0,0,0,0.04)',
    'input-border':       'rgba(0,0,0,0.08)',
    'scroll-thumb':       '#D4D4D4',
    'scroll-thumb-hover': '#A3A3A3',
    'gradient-1':         'rgba(13,13,13,0.06)',
    'gradient-2':         'rgba(13,13,13,0.02)',
    'gray-1':  '#FAFAFA',
    'gray-2':  '#F5F5F5',
    'gray-3':  '#EEEEEE',
    'gray-4':  '#E5E5E5',
    'gray-5':  '#A3A3A3',
    'gray-6':  '#595959',
    'gray-7':  '#525252',
    'gray-8':  '#404040',
    'gray-9':  '#262626',
    'gray-10': '#262626',
    'gray-11': '#111111',
  },
};
