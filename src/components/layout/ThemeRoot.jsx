import { useTheme } from '@/hooks/useTheme';

// Apply the existing saved/system preference on every route, including login.
export default function ThemeRoot({ children }) {
  useTheme();
  return children;
}
