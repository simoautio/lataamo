import { Bike, Bus, Car, Truck } from "lucide-react";

export const VEHICLE_ICONS = [
  { id: "car", labelEn: "Car", labelFi: "Henkilöauto" },
  { id: "suv", labelEn: "SUV", labelFi: "Maasturi" },
  { id: "van", labelEn: "Van", labelFi: "Pakettiauto" },
  { id: "bike", labelEn: "Bike", labelFi: "Moottoripyörä" },
] as const;

export function VehicleIcon({ icon, className = "h-4 w-4" }: { icon?: string; className?: string }) {
  switch (icon) {
    case "suv":
      return <Truck className={className} />;
    case "van":
      return <Bus className={className} />;
    case "bike":
      return <Bike className={className} />;
    default:
      return <Car className={className} />;
  }
}
