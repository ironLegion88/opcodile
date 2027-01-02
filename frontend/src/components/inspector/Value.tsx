/**
 * A value in the cell of a table. One that the last step changed stands over its old value, and both fit into the height
 * of a row, so that the rows below stay where they are. The cell has no padding of its own above and below.
 */
export default function Value({ was, children }: { was?: string; children: React.ReactNode }) {
  if (was === undefined) return <span className="block py-1">{children}</span>;
  return (
    <>
      <span className="block leading-[15px]">{children}</span>
      <span className="was block text-[11px] leading-[11px]">{was}</span>
    </>
  );
}
