import { formatFloat, formatInt } from "@/lib/format";
import type { CountryDetails } from "@/features/eu4/types/models";
import { InheritanceValueBreakdown } from "./InheritanceValueBreakdown";
import { useIsJuniorPartner } from "./detailHooks";
import { RulerName } from "./RulerName";
import {
  ArmyTraditionIcon,
  ArtilleryIcon,
  CavalryIcon,
  CorruptionIcon,
  DisciplineIcon,
  MilitaryTacticsIcon,
  DebtIcon,
  GalleyIcon,
  GoldIcon,
  HeavyShipIcon,
  InfantryIcon,
  InflationIcon,
  InnovativenessIcon,
  LightShipIcon,
  ManpowerIcon,
  RulerIcon,
  OverextensionIcon,
  PowerProjectionIcon,
  PrestigeIcon,
  ProfessionalismIcon,
  ReligiousUnityIcon,
  StabilityIcon,
  TransportIcon,
  AdminManaIcon,
  DiplomaticManaIcon,
  MilitaryManaIcon,
  IdeaGroupsIcon,
  ReinforcementsIcon,
  MaxManpowerIcon,
  AdminTechIcon,
  DiplomaticTechIcon,
  MilitaryTechIcon,
  MercenaryIcon,
  DevelopmentIcon,
  AutonomyDevelopmentIcon,
  AverageAutonomyIcon,
  ProvincesIcon,
  LegitimacyIcon,
  RepublicanTraditionIcon,
  DevotionIcon,
  HordeUnityIcon,
  MeritocracyIcon,
  AbsolutismIcon,
  MercantilismIcon,
  SplendorIcon,
  MerchantIcon,
  ColonistIcon,
  DiplomatIcon,
  MissionaryIcon,
  AdminManaFocusedIcon,
  MilitaryManaFocusedIcon,
  DiplomaticManaFocusedIcon,
  LandForceLimitIcon,
  LandMoraleIcon,
  NavalMoraleIcon,
  NavyTraditionIcon,
} from "../../components/icons";
import { PersonalityAvatar } from "../../components/avatars";
import CheckCircleIcon from "@heroicons/react/24/outline/CheckCircleIcon";
import { HelpTooltip } from "@/components/HelpTooltip";
import { LeaderStats } from "../../components/LeaderStats";
import { Card } from "@/components/Card";
import { MoraleText } from "../../components/MoraleText";
import { CountryStatPopover } from "../../components/stat-breakdown/CountryStatPopover";

interface CountryDetailsProps {
  details: CountryDetails;
}

const IdeasList = ({ ideas }: Pick<CountryDetails, "ideas">) => (
  <ul>
    {ideas.map(([key, count]) => {
      // Not every idea group has the suffix, like absolutism_idea_groups_expanded
      const name = key.replace(/_ideas$/, "");
      return (
        <li key={key} className="flex items-center gap-2">
          <span className="min-w-0 grow truncate" title={name}>
            {name}
          </span>
          <span className="flex shrink-0">
            {Array.from({ length: 7 }, (_, i) =>
              i < count ? (
                <CheckCircleIcon className="h-4 w-4" key={i} />
              ) : (
                <span
                  key={i}
                  className="h-4 w-4 rounded-full outline outline-1 -outline-offset-2"
                />
              ),
            )}
          </span>
        </li>
      );
    })}
  </ul>
);

const GovernmentStrength = ({
  government_strength,
}: Pick<CountryDetails, "government_strength">) => {
  switch (government_strength.kind) {
    case "Legitimacy":
      return (
        <div className="flex text-right">
          <LegitimacyIcon />
          <span className="grow">{formatInt(government_strength.value)}</span>
        </div>
      );
    case "Republic":
      return (
        <div className="flex text-right">
          <RepublicanTraditionIcon />
          <span className="grow">{formatInt(government_strength.value)}</span>
        </div>
      );
    case "Devotion":
      return (
        <div className="flex text-right">
          <DevotionIcon />
          <span className="grow">{formatInt(government_strength.value)}</span>
        </div>
      );
    case "Horde":
      return (
        <div className="flex text-right">
          <HordeUnityIcon />
          <span className="grow">{formatInt(government_strength.value)}</span>
        </div>
      );
    case "Meritocracy":
      return (
        <div className="flex text-right">
          <MeritocracyIcon />
          <span className="grow">{formatInt(government_strength.value)}</span>
        </div>
      );
    case "Native":
      return (
        <div className="flex text-right">
          <LegitimacyIcon />
          <span className="grow">---</span>
        </div>
      );
  }
};

export const CountryDetailsDescriptions = ({ details }: CountryDetailsProps) => {
  const { ruler, ideas } = details;
  const isJuniorPartner = useIsJuniorPartner(details);

  return (
    <div className="flex flex-wrap justify-center gap-8">
      <Card className="flex w-80 flex-col gap-4 p-4">
        <div className="grid grid-cols-3 gap-4">
          <div>
            <div className="flex text-right">
              {details.national_focus === "ADM" ? <AdminManaFocusedIcon /> : <AdminManaIcon />}
              <span className="grow">{formatInt(details.adm_mana)}</span>
            </div>

            <div className="flex text-right">
              <GoldIcon />
              <span className="grow">{formatInt(details.treasury)}</span>
            </div>

            <div className="flex text-right">
              <PrestigeIcon />
              <div className="grow">{formatInt(details.prestige)}</div>
            </div>

            <div className="flex text-right">
              <InnovativenessIcon />
              <span className="grow">{formatInt(details.innovativeness)}</span>
            </div>

            <div className="flex text-right">
              <DevelopmentIcon />
              <span className="grow">{formatInt(details.raw_development)}</span>
            </div>
            <div className="flex text-right">
              <ProvincesIcon />
              <span className="grow">{formatInt(details.num_cities)}</span>
            </div>
            <div className="flex text-right">
              <AbsolutismIcon />
              <span className="grow">{formatInt(details.absolutism)}</span>
            </div>
            <div className="flex text-right">
              <AdminTechIcon />
              <span className="grow">{formatInt(details.technology.adm_tech)}</span>
            </div>
          </div>

          <div>
            <div className="flex text-right">
              {details.national_focus === "DIP" ? (
                <DiplomaticManaFocusedIcon />
              ) : (
                <DiplomaticManaIcon />
              )}
              <span className="grow">{formatInt(details.dip_mana)}</span>
            </div>
            <div className="flex text-right">
              <DebtIcon />
              <span className="grow">{formatInt(details.debt)}</span>
            </div>
            <div className="flex text-right">
              <StabilityIcon />
              <span className="grow">{formatInt(details.stability)}</span>
            </div>
            <div className="flex text-right">
              <CorruptionIcon />
              <span className="grow">{formatInt(details.corruption)}</span>
            </div>
            <div className="flex text-right">
              <AutonomyDevelopmentIcon />
              <span className="grow">{formatInt(details.development)}</span>
            </div>
            <div className="flex text-right">
              <OverextensionIcon />
              <span className="grow">{formatInt(details.overextension * 100)}%</span>
            </div>
            <div className="flex text-right">
              <MercantilismIcon />
              <span className="grow">{formatInt(details.mercantilism)}</span>
            </div>
            <div className="flex text-right">
              <DiplomaticTechIcon />
              <span className="grow">{formatInt(details.technology.dip_tech)}</span>
            </div>
          </div>

          <div>
            <div className="flex text-right">
              {details.national_focus === "MIL" ? (
                <MilitaryManaFocusedIcon />
              ) : (
                <MilitaryManaIcon />
              )}
              <span className="grow">{formatInt(details.mil_mana)}</span>
            </div>
            <div className="flex text-right">
              <InflationIcon />
              <span className="grow">{formatFloat(details.inflation, 2)}%</span>
            </div>
            <div className="flex text-right">
              <PowerProjectionIcon />
              <span className="grow">{formatInt(details.power_projection)}</span>
            </div>
            <GovernmentStrength government_strength={details.government_strength} />
            <div className="flex text-right">
              <AverageAutonomyIcon />
              <span className="grow">
                {formatInt(100 - (details.development / details.raw_development) * 100 || 0)}%
              </span>
            </div>
            <div className="flex text-right">
              <ReligiousUnityIcon />
              <span className="grow">{formatInt(details.religious_unity * 100)}%</span>
            </div>
            <div className="flex text-right">
              <SplendorIcon />
              <span className="grow">{formatInt(details.splendor)}</span>
            </div>
            <div className="flex text-right">
              <MilitaryTechIcon />
              <span className="grow">{formatInt(details.technology.mil_tech)}</span>
            </div>
          </div>
        </div>

        <div className="flex justify-around">
          <div className="flex items-center gap-1">
            <MerchantIcon />
            <div>{formatInt(details.merchants)}</div>
          </div>
          <div className="flex items-center gap-1">
            <ColonistIcon />
            <div>{formatInt(details.colonists)}</div>
          </div>
          <div className="flex items-center gap-1">
            <DiplomatIcon />
            <div>{formatInt(details.diplomats)}</div>
          </div>
          <div className="flex items-center gap-1">
            <MissionaryIcon />
            <div>{formatInt(details.missionaries)}</div>
          </div>
        </div>

        <div>
          <div>Religion: {details.religion}</div>
          <div>Primary culture: {details.primary_culture}</div>
          <div className="flex gap-1">
            Country ID: {details.id}{" "}
            <HelpTooltip help="Lowest country ID decides which army arrives first in case of a tie" />
          </div>
        </div>
      </Card>

      <Card className="flex w-80 flex-col gap-4 p-4">
        <div className="flex justify-around">
          <div className="flex items-center gap-1">
            <ManpowerIcon />
            <div>{formatInt(details.manpower)}K</div>
          </div>
          <div className="flex items-center gap-1">
            <ReinforcementsIcon />
            <div>
              {formatInt(
                details.infantryUnits.count +
                  details.cavalryUnits.count +
                  details.artilleryUnits.count -
                  details.infantryUnits.strength -
                  details.cavalryUnits.strength -
                  details.artilleryUnits.strength,
              )}
              K
            </div>
          </div>
          <div className="flex items-center gap-1">
            <MaxManpowerIcon />
            <div>{formatInt(details.max_manpower)}K</div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-8">
          <div>
            <div className="flex text-right">
              <LandMoraleIcon />
              <span className="grow">
                <CountryStatPopover
                  tag={details.tag}
                  name={details.name}
                  stat="landMorale"
                  summary={details.land_morale}
                />
              </span>
            </div>
            <div className="flex text-right">
              <DisciplineIcon />
              <span className="grow">
                <CountryStatPopover
                  tag={details.tag}
                  name={details.name}
                  stat="discipline"
                  summary={details.discipline}
                />
              </span>
            </div>
            <div className="flex text-right">
              <MilitaryTacticsIcon />
              <span className="grow">
                <CountryStatPopover
                  tag={details.tag}
                  name={details.name}
                  stat="militaryTactics"
                  summary={details.military_tactics}
                />
              </span>
            </div>
            <div className="flex text-right">
              <NavalMoraleIcon alt="Naval morale (estimate)" />
              <span className="grow">
                <MoraleText value={details.armed_forces.navalMorale} />
              </span>
            </div>
            <div className="mt-2 flex text-right">
              <ProfessionalismIcon />
              <span className="grow">{formatInt(details.professionalism * 100)}%</span>
            </div>
            <div className="flex text-right">
              <ArmyTraditionIcon />
              <span className="grow">{formatInt(details.army_tradition)}</span>
            </div>

            <div className="flex text-right">
              <NavyTraditionIcon />
              <span className="grow">{formatInt(details.navy_tradition)}</span>
            </div>
          </div>
          <div>
            <div className="flex text-right">
              <InfantryIcon />
              <span className="grow">{formatInt(details.infantryUnits.count)}</span>
            </div>

            <div className="flex text-right">
              <CavalryIcon />
              <div className="grow">{formatInt(details.cavalryUnits.count)}</div>
            </div>

            <div className="flex text-right">
              <ArtilleryIcon />
              <span className="grow">{formatInt(details.artilleryUnits.count)}</span>
            </div>

            <div className="flex text-right">
              <MercenaryIcon />
              <span className="grow">{formatInt(details.mercenaryUnits.count)}</span>
            </div>

            <div className="mt-2 flex text-right">
              <LandForceLimitIcon />
              <span className="grow">
                <CountryStatPopover
                  tag={details.tag}
                  name={details.name}
                  stat="landForceLimit"
                  summary={details.land_force_limit}
                />
              </span>
            </div>
          </div>
          <div>
            <div className="flex text-right">
              <HeavyShipIcon />
              <span className="grow">{formatInt(details.heavyShipUnits)}</span>
            </div>

            <div className="flex text-right">
              <LightShipIcon />
              <span className="grow">{formatInt(details.lightShipUnits)}</span>
            </div>

            <div className="flex text-right">
              <GalleyIcon />
              <span className="grow">{formatInt(details.galleyUnits)}</span>
            </div>

            <div className="flex text-right">
              <TransportIcon />
              <span className="grow">{formatInt(details.transportUnits)}</span>
            </div>
          </div>
        </div>

        <div className="flex justify-around">
          {(
            [
              ["infantryCombatAbility", details.infantry_combat_ability, "Infantry", InfantryIcon],
              ["cavalryCombatAbility", details.cavalry_combat_ability, "Cavalry", CavalryIcon],
              [
                "artilleryCombatAbility",
                details.artillery_combat_ability,
                "Artillery",
                ArtilleryIcon,
              ],
            ] as const
          ).map(([stat, summary, kind, Icon]) => (
            <div key={stat} className="flex items-center gap-1">
              <Icon alt={`${kind} combat ability`} />
              <CountryStatPopover
                tag={details.tag}
                name={details.name}
                stat={stat}
                summary={summary}
              />
            </div>
          ))}
        </div>

        {details.bestGeneral || details.bestAdmiral ? (
          <div>
            <div>BEST LEADERS:</div>
            {details.bestGeneral ? (
              <div className="ml-2 flex gap-2">
                <div className="grow">
                  {details.bestGeneral.kind} {details.bestGeneral.name}
                </div>
                <LeaderStats {...details.bestGeneral} />
              </div>
            ) : null}
            {details.bestAdmiral ? (
              <div className="ml-2 flex gap-2">
                <div className="grow">
                  {details.bestAdmiral.kind} {details.bestAdmiral.name}
                </div>
                <LeaderStats {...details.bestAdmiral} />
              </div>
            ) : null}
          </div>
        ) : null}
      </Card>

      <Card className="flex w-64 flex-col gap-2 p-4">
        <div className="flex items-center gap-2">
          <div>
            <RulerIcon />
          </div>
          <div className="grow text-lg">
            <RulerName name={ruler.name} regency={ruler.regency} />
          </div>
          <div>Age: {ruler.age}</div>
        </div>
        <div>
          <div className="flex justify-around text-2xl">
            <div className="flex gap-1">
              <AdminManaIcon /> <span>{ruler.adm}</span>
            </div>
            <div className="flex gap-1">
              <DiplomaticManaIcon /> <span>{ruler.dip}</span>
            </div>
            <div className="flex gap-1">
              <MilitaryManaIcon /> <span>{ruler.mil}</span>
            </div>
          </div>
          <div className="flex justify-center">
            {ruler.personalities.map((personality) => (
              <PersonalityAvatar key={personality.id} {...personality} />
            ))}
          </div>
          <div className="flex">
            <div>Inaugurated:</div>
            <div className="grow text-right">{ruler.ascended}</div>
          </div>
          <div className="flex">
            <div>Culture:</div>
            <div className="grow text-right">{ruler.culture}</div>
          </div>
          <div className="flex">
            <div>Religion:</div>
            <div className="grow text-right">{ruler.religion}</div>
          </div>
        </div>

        <div className="mt-2 flex items-center justify-center gap-2">
          <div>
            Inheritance value:{" "}
            <span>
              {!isJuniorPartner
                ? details.inheritance.inheritance_value
                : details.inheritance.pu_inheritance_value}
            </span>
          </div>
          <InheritanceValueBreakdown details={details} />
        </div>
      </Card>

      <Card className="flex w-80 flex-col gap-2 p-4">
        <div className="flex gap-2">
          <IdeaGroupsIcon />
          <div className="grow text-lg">Ideas</div>
          <div>{formatInt(ideas.reduce((acc, [, count]) => acc + count, 0))}</div>
        </div>
        <IdeasList ideas={ideas} />
      </Card>
    </div>
  );
};
