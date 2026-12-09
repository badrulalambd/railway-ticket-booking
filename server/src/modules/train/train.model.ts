import { db } from "../../config/db.js";


export interface ICoach {
  name: string;
  type: string;
  totalSeats: number;
}

export interface ITrain {
  _id: string;
  name: string;
  trainNumber: string;
  type: "Intercity" | "Mail" | "Commuter";
  fromStation: string;
  toStation: string;
  departureTime: string;
  arrivalTime: string;
  duration: string;
  distance: number;
  fare: number;
  coaches: {
    name: string;
    type: string;
    totalSeats: number;
  }[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export const trainCollection = db.collection<ITrain>("trains");