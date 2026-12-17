import { Chip } from '@heroui/react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

describe('Chip', () => {
  it('renders status meaning as readable text rather than color alone', () => {
    render(<Chip color="success">成功 · 样例全部通过</Chip>);

    expect(screen.getByText('成功 · 样例全部通过')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('exposes a navigable tag as a link', () => {
    render(
      <Chip<'a'>
        href="/problems?tag=dp"
        render={({ children, ...props }) => <a {...props}>{children}</a>}
      >
        动态规划
      </Chip>,
    );

    const tag = screen.getByRole('link', { name: '动态规划' });
    expect(tag).toHaveAttribute('data-slot', 'chip');
    expect(tag).toHaveAttribute('href', '/problems?tag=dp');
  });
});
