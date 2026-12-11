export const LOT_CODES = ["D.02", "G22", "J2", "P31", "T22", "T23", "X34"] as const;
export const LOGO = "/images/logo.png";
export const HOUSES = [
  {
    "id": 1,
    "area": 55,
    "features": [
      "Varanda",
      "Sala de estar",
      "2 quartos",
      "Cozinha americana",
      "Banheiro social",
      "Área de serviço"
    ],
    "price": 115000,
    "image": "/images/planta-1.jpg"
  },
  {
    "id": 2,
    "area": 58,
    "features": [
      "Varanda",
      "Sala de estar",
      "2 quartos, sendo 1 suíte",
      "Cozinha americana",
      "Banheiro social",
      "Área de serviço"
    ],
    "price": 140000,
    "image": "/images/planta-2.jpg"
  },
  {
    "id": 3,
    "area": 63,
    "features": [
      "Garagem coberta",
      "Sala de estar e jantar",
      "2 quartos, sendo 1 suíte",
      "Cozinha",
      "Banheiro social",
      "Área de serviço"
    ],
    "price": 155000,
    "image": "/images/planta-3.jpg"
  },
  {
    "id": 4,
    "area": 70,
    "features": [
      "Varanda",
      "Sala de estar e jantar",
      "3 quartos (1 suíte + 1 suíte reversível)",
      "Cozinha",
      "Banheiro social",
      "Área de serviço"
    ],
    "price": 175000,
    "image": "/images/planta-4.jpg"
  },
  {
    "id": 5,
    "area": 79,
    "features": [
      "Garagem coberta",
      "Sala de estar e jantar",
      "3 quartos (1 suíte + 1 suíte reversível)",
      "Cozinha",
      "Banheiro social",
      "Área de serviço"
    ],
    "price": 184000,
    "image": "/images/planta-5.jpg"
  },
  {
    "id": 6,
    "area": 96,
    "features": [
      "Garagem coberta p/ 2 carros",
      "Sala de estar e jantar",
      "3 quartos (1 suíte + 1 suíte reversível)",
      "Cozinha",
      "Banheiro social",
      "Área de serviço"
    ],
    "price": 260000,
    "image": "/images/planta-6.jpg"
  },
  {
    "id": 7,
    "area": 109,
    "features": [
      "Garagem coberta p/ 2 carros",
      "Sala de estar e jantar integradas",
      "3 quartos (1 suíte + 1 suíte reversível)",
      "Cozinha",
      "Banheiro social",
      "Área de serviço"
    ],
    "price": 310000,
    "image": "/images/planta-7.jpg"
  }
] as const;
export type LotCode = string;
export type LotState = { code: LotCode; name?:string; sizeM2?:number|null; status: "disponivel" | "reservado" };
export type Reservation = { id: string; lotCode: LotCode; lotName?:string; clientName: string; phone: string; houseId: number | null; desiredChanges: string; createdAt: string };
export const money = (value: number) => value.toLocaleString("pt-BR", {style:"currency",currency:"BRL"});
