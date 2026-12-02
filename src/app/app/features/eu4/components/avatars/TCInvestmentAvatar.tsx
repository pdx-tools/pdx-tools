import type { LocalizedObj } from "@/features/eu4/types/models";
import { Tooltip } from "@/components/Tooltip";
import { Sprite, spriteDimension } from "@/components/Sprite";
import investmentData from "@/images/eu4/tc-investments/investments.json";
import investmentImage from "@/images/eu4/tc-investments/investments.webp";

const dimensions = spriteDimension({
  data: investmentData,
  spriteCell: { width: 48, height: 48 },
});

export const TcInvestmentAvatar = ({ id, name }: LocalizedObj) => {
  if (!(id in investmentData)) {
    return <div>{id}</div>;
  }

  const index = investmentData[id as keyof typeof investmentData];
  return (
    <Tooltip>
      <Tooltip.Trigger className="h-12 w-12">
        <Sprite src={investmentImage} dimensions={dimensions} index={index} alt={name} />
      </Tooltip.Trigger>
      <Tooltip.Content>{name}</Tooltip.Content>
    </Tooltip>
  );
};
