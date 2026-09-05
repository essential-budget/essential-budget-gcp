import { Card, CardContent } from '@/components/ui/card';

// The explicit empty state for a module that C0 frames but does not build
// (R13): Support and Insights land with milestone C.

export function ModulePlaceholder({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <h1 className="text-2xl font-semibold">{title}</h1>
      <Card>
        <CardContent>
          <p className="text-sm text-muted-foreground">{children}</p>
        </CardContent>
      </Card>
    </>
  );
}
