import { Table, type TableProps } from "antd";
import { ToggleAction } from "./DetailsDisclosure";

export function DetailsTable<T extends object>({ columns = [], expandable, ...props }: TableProps<T>) {
  return (
    <Table<T>
      {...props}
      columns={[...columns, Table.EXPAND_COLUMN]}
      expandable={{
        ...expandable,
        columnWidth: 128,
        expandIcon: ({ expanded, expandable: canExpand, record, onExpand }) =>
          canExpand && (
            <button
              type="button"
              className="table-details-toggle"
              aria-expanded={expanded}
              onClick={(event) => {
                event.stopPropagation();
                onExpand(record, event);
              }}
            >
              <ToggleAction expanded={expanded} />
            </button>
          ),
      }}
    />
  );
}
