import { formatInt } from "@/lib/format";
import type { ScreenshotOverlayData, TableCell } from "@/wasm/wasm_eu5";

/**
 * The panel of a world screenshot, with the values of the map mode. A half
 * size screenshot has it at half size too.
 */
export function drawScreenshotCaption(
  overlayData: ScreenshotOverlayData,
  fullResolution: boolean,
  worldHeight: number,
): ImageBitmap {
  const multiplier = fullResolution ? 2 : 1;
  const baseFontSize = Math.trunc((worldHeight * multiplier) / 200);
  const padding = 24 * multiplier;
  const headerSpacing = 64 * multiplier;

  // Create a temporary canvas just for measuring text
  const tempCanvas = new OffscreenCanvas(1, 1);
  const tempCtxRaw = tempCanvas.getContext("2d");
  if (!tempCtxRaw) {
    throw new Error("Failed to create temporary canvas context");
  }
  const tempCtx = tempCtxRaw;

  // Fonts
  const headerFont = `700 ${baseFontSize}px ui-sans-serif, system-ui, sans-serif`;
  const bodyFont = `400 ${Math.trunc(baseFontSize * 0.8)}px ui-sans-serif, system-ui, sans-serif`;
  const bodyLineHeight = Math.trunc(baseFontSize * 0.9);

  // Helper function to convert TableCell to display string
  function cellToString(cell: TableCell): string {
    if (cell.type === "text") {
      return cell.value;
    } else if (cell.type === "integer") {
      return formatInt(cell.value);
    } else if (cell.type === "float") {
      return cell.value.value.toFixed(cell.value.decimals);
    }
    return "";
  }

  // Header measurements
  tempCtx.font = headerFont;
  const titleMetrics = tempCtx.measureText(overlayData.title);
  const dateAndPatchText = `${overlayData.date} (${overlayData.patchVersion})`;
  const dateAndPatchMetrics = tempCtx.measureText(dateAndPatchText);
  const headerHeight = titleMetrics.actualBoundingBoxAscent + titleMetrics.actualBoundingBoxDescent;
  const maxHeaderWidth = titleMetrics.width + headerSpacing + dateAndPatchMetrics.width;

  // Table data
  tempCtx.font = bodyFont;
  // A table without rows has nothing to head.
  const [leftTable, rightTable] = [overlayData.body.leftTable, overlayData.body.rightTable].map(
    (table) => (table.rows.length > 0 ? table : { title: undefined, headers: [], rows: [] }),
  );
  const maxRows = overlayData.body.maxRows || 10;
  const leftRows = leftTable.rows.slice(0, maxRows);
  const rightRows = rightTable.rows.slice(0, maxRows);
  const columnSpacing = 40 * multiplier;
  const tableGap = 80 * multiplier;

  // Helper function to calculate column widths
  function calculateColumnWidths(table: any, rows: TableCell[][]): number[] {
    return table.headers.map((header: string, colIndex: number) => {
      let maxWidth = tempCtx.measureText(header).width;
      rows.forEach((row) => {
        const cell = row[colIndex];
        const cellData = cell ? cellToString(cell) : "";
        const cellWidth = tempCtx.measureText(cellData).width;
        maxWidth = Math.max(maxWidth, cellWidth);
      });
      return maxWidth;
    });
  }

  // Calculate table dimensions
  const leftColumnWidths = calculateColumnWidths(leftTable, leftRows);
  const rightColumnWidths = calculateColumnWidths(rightTable, rightRows);

  const leftTableWidth =
    leftColumnWidths.reduce((sum, width) => sum + width, 0) +
    (leftColumnWidths.length - 1) * columnSpacing;
  const rightTableWidth =
    rightColumnWidths.reduce((sum, width) => sum + width, 0) +
    (rightColumnWidths.length - 1) * columnSpacing;

  // Adjust for table titles
  const adjustedLeftTableWidth = leftTable.title
    ? Math.max(leftTableWidth, tempCtx.measureText(leftTable.title).width)
    : leftTableWidth;
  const adjustedRightTableWidth = rightTable.title
    ? Math.max(rightTableWidth, tempCtx.measureText(rightTable.title).width)
    : rightTableWidth;

  const totalTableWidth = adjustedLeftTableWidth + tableGap + adjustedRightTableWidth;

  // Layout calculations
  const titleRowHeight = leftTable.title || rightTable.title ? bodyLineHeight : 0;
  const totalBodyHeight =
    titleRowHeight + (1 + Math.max(leftRows.length, rightRows.length)) * bodyLineHeight;
  const backdropWidth = Math.max(maxHeaderWidth, totalTableWidth) + padding * 2;
  const backdropHeight = headerHeight + totalBodyHeight + padding * 4;

  // Create overlay canvas sized exactly to fit the infographic
  const overlayCanvas = new OffscreenCanvas(Math.ceil(backdropWidth), Math.ceil(backdropHeight));
  const ctxRaw = overlayCanvas.getContext("2d");
  if (!ctxRaw) {
    throw new Error("Failed to create overlay canvas context");
  }
  const ctx = ctxRaw;

  // Draw backdrop
  ctx.fillStyle = "#20272c";
  ctx.beginPath();
  ctx.roundRect(0, 0, backdropWidth, backdropHeight, 20 * multiplier);
  ctx.fill();

  // Draw content
  ctx.fillStyle = "#ffffff";
  let currentY = padding;

  // Header
  ctx.font = headerFont;
  currentY += headerHeight;
  ctx.fillText(overlayData.title, padding, currentY);
  const rightAlignX = backdropWidth - padding - dateAndPatchMetrics.width;
  ctx.fillText(dateAndPatchText, rightAlignX, currentY);

  // Tables
  ctx.font = bodyFont;
  currentY += padding;

  const leftTableX = padding;
  const rightTableX = leftTableX + adjustedLeftTableWidth + tableGap;

  // Helper function to render a table
  function renderTable(table: any, rows: TableCell[][], columnWidths: number[], startX: number) {
    let y = currentY;

    // Table title
    if (table.title) {
      y += bodyLineHeight;
      ctx.fillText(table.title, startX, y);
    }

    // Headers
    y += bodyLineHeight;
    let x = startX;
    table.headers.forEach((header: string, colIndex: number) => {
      ctx.fillText(header, x, y);
      x += columnWidths[colIndex] + columnSpacing;
    });

    // Data rows
    rows.forEach((row: TableCell[]) => {
      y += bodyLineHeight;
      x = startX;
      row.forEach((cell: TableCell, colIndex: number) => {
        const cellData = cellToString(cell);
        // Right-align numeric columns (except first column)
        if (colIndex > 0 && (cell.type === "integer" || cell.type === "float")) {
          const textWidth = ctx.measureText(cellData).width;
          ctx.fillText(cellData, x + columnWidths[colIndex] - textWidth, y);
        } else {
          ctx.fillText(cellData, x, y);
        }
        x += columnWidths[colIndex] + columnSpacing;
      });
    });
  }

  // Render both tables
  renderTable(leftTable, leftRows, leftColumnWidths, leftTableX);
  renderTable(rightTable, rightRows, rightColumnWidths, rightTableX);

  return overlayCanvas.transferToImageBitmap();
}
