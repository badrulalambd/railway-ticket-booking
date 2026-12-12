import { ObjectId } from "mongodb";
import { trainCollection, type ITrain } from "./train.model.js";
import type { ServiceResult } from "../auth/auth.service.js";

/**
 * LAYER: SERVICE — train CRUD for the staff dashboard (train-mgmt stage).
 *
 * Authorization happens BEFORE this layer, in middleware
 * (requireAuth + requireRole("staff", "admin") on every mutating route),
 * so these functions are only ever reached with an authorized caller.
 *
 * Conventions (docs/03 §2.1):
 *  - services never touch Express — results come back as ServiceResult;
 *  - validation lives here, the controller only maps codes → status codes;
 *  - `_id` in `trains` is a STRING (the existing three documents were
 *    seeded that way and the model declares `_id: string`), so creates
 *    mint a 24-hex string id and lookups match plain strings — never an
 *    ObjectId, which would silently miss the seeded rows.
 */

export interface TrainCoachInput {
  name: string;
  type: string;
  totalSeats: number;
}

/** The editable shape of a train (everything except server-owned fields). */
export interface TrainInput {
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
  coaches: TrainCoachInput[];
  isActive: boolean;
}

const TRAIN_TYPES = ["Intercity", "Mail", "Commuter"] as const;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const TRAIN_NUMBER_PATTERN = /^[A-Za-z0-9-]{1,20}$/;

const fail = (message: string): ServiceResult<never> => ({
  ok: false,
  code: "INVALID_TRAIN",
  message,
});

/**
 * Validate a request body into a clean TrainInput.
 * Every message names the offending field so the UI can show it inline.
 */
function validateTrain(raw: unknown): ServiceResult<TrainInput> {
  if (typeof raw !== "object" || raw === null) {
    return fail("A train object is required in the request body");
  }
  const body = raw as Record<string, unknown>;

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return fail("Name is required");
  if (name.length > 100) return fail("Name must be 100 characters or fewer");

  const trainNumber = typeof body.trainNumber === "string" ? body.trainNumber.trim() : "";
  if (!trainNumber) return fail("Train number is required");
  if (!TRAIN_NUMBER_PATTERN.test(trainNumber)) {
    return fail("Train number must be 1-20 letters, digits or hyphens (e.g. 701)");
  }

  const type = body.type;
  if (typeof type !== "string" || !(TRAIN_TYPES as readonly string[]).includes(type)) {
    return fail("Type must be one of: Intercity, Mail, Commuter");
  }

  const fromStation = typeof body.fromStation === "string" ? body.fromStation.trim() : "";
  if (!fromStation) return fail("From station is required");
  if (fromStation.length > 100) {
    return fail("From station must be 100 characters or fewer");
  }

  const toStation = typeof body.toStation === "string" ? body.toStation.trim() : "";
  if (!toStation) return fail("To station is required");
  if (toStation.length > 100) {
    return fail("To station must be 100 characters or fewer");
  }
  if (fromStation.toLowerCase() === toStation.toLowerCase()) {
    return fail("From and to stations must be different");
  }

  const departureTime =
    typeof body.departureTime === "string" ? body.departureTime.trim() : "";
  if (!TIME_PATTERN.test(departureTime)) {
    return fail("Departure time must be in HH:MM format (e.g. 07:00)");
  }

  const arrivalTime = typeof body.arrivalTime === "string" ? body.arrivalTime.trim() : "";
  if (!TIME_PATTERN.test(arrivalTime)) {
    return fail("Arrival time must be in HH:MM format (e.g. 12:20)");
  }

  const duration = typeof body.duration === "string" ? body.duration.trim() : "";
  if (!duration) return fail("Duration is required (e.g. 5h 20m)");
  if (duration.length > 50) return fail("Duration must be 50 characters or fewer");

  const distance = body.distance;
  if (typeof distance !== "number" || !Number.isFinite(distance) || distance <= 0) {
    return fail("Distance must be a number greater than 0 (km)");
  }
  if (distance > 5000) return fail("Distance must be 5000 km or fewer");

  const fare = body.fare;
  if (typeof fare !== "number" || !Number.isFinite(fare) || fare <= 0) {
    return fail("Fare must be a number greater than 0 (BDT)");
  }
  if (fare > 1_000_000) return fail("Fare must be 1,000,000 or fewer");

  const rawCoaches = body.coaches;
  if (!Array.isArray(rawCoaches) || rawCoaches.length === 0) {
    return fail("At least one coach is required");
  }
  if (rawCoaches.length > 20) return fail("A train can have at most 20 coaches");
  const coaches: TrainCoachInput[] = [];
  for (let i = 0; i < rawCoaches.length; i++) {
    const c = rawCoaches[i] as Record<string, unknown>;
    if (typeof c !== "object" || c === null) {
      return fail(`Coach ${i + 1} is invalid`);
    }
    const cname = typeof c.name === "string" ? c.name.trim() : "";
    const ctype = typeof c.type === "string" ? c.type.trim() : "";
    const seats = c.totalSeats;
    if (!cname) return fail(`Coach ${i + 1}: name is required`);
    if (!ctype) return fail(`Coach ${i + 1}: type is required`);
    if (
      typeof seats !== "number" ||
      !Number.isInteger(seats) ||
      seats < 1 ||
      seats > 1000
    ) {
      return fail(`Coach ${i + 1}: total seats must be a whole number 1-1000`);
    }
    coaches.push({ name: cname, type: ctype, totalSeats: seats });
  }

  const isActive = body.isActive;
  if (typeof isActive !== "boolean") {
    return fail("isActive must be a boolean");
  }

  return {
    ok: true,
    data: {
      name,
      trainNumber,
      type: type as TrainInput["type"],
      fromStation,
      toStation,
      departureTime,
      arrivalTime,
      duration,
      distance,
      fare,
      coaches,
      isActive,
    },
  };
}

const loadAllTrains = async (): Promise<ITrain[]> => {
  const cursor = trainCollection.find({});
  return cursor.toArray();
};

/** `POST /api/v1/train` — create after validating + unique train number. */
const createTrain = async (raw: unknown): Promise<ServiceResult<ITrain>> => {
  const parsed = validateTrain(raw);
  if (!parsed.ok) return parsed;

  const existing = await trainCollection.findOne({
    trainNumber: parsed.data.trainNumber,
  });
  if (existing) {
    return {
      ok: false,
      code: "DUPLICATE_TRAIN_NUMBER",
      message: `A train with number ${parsed.data.trainNumber} already exists`,
    };
  }

  const now = new Date().toISOString();
  const train: ITrain = {
    // String id — matches the seeded documents (see file header).
    _id: new ObjectId().toHexString(),
    ...parsed.data,
    createdAt: now,
    updatedAt: now,
  };
  await trainCollection.insertOne(train);
  return { ok: true, data: train };
};

/** `PATCH /api/v1/train/:id` — full-form update of an existing train. */
const updateTrain = async (id: string, raw: unknown): Promise<ServiceResult<ITrain>> => {
  if (!id) return fail("A train id is required");

  const parsed = validateTrain(raw);
  if (!parsed.ok) return parsed;

  const existing = await trainCollection.findOne({ _id: id });
  if (!existing) {
    return {
      ok: false,
      code: "TRAIN_NOT_FOUND",
      message: "Train not found",
    };
  }

  const duplicate = await trainCollection.findOne({
    trainNumber: parsed.data.trainNumber,
    _id: { $ne: id },
  });
  if (duplicate) {
    return {
      ok: false,
      code: "DUPLICATE_TRAIN_NUMBER",
      message: `A train with number ${parsed.data.trainNumber} already exists`,
    };
  }

  const updatedAt = new Date().toISOString();
  await trainCollection.updateOne({ _id: id }, { $set: { ...parsed.data, updatedAt } });
  return {
    ok: true,
    data: { ...existing, ...parsed.data, updatedAt },
  };
};

/** `DELETE /api/v1/train/:id` — permanent removal (confirmed in the UI). */
const deleteTrain = async (id: string): Promise<ServiceResult<{ _id: string }>> => {
  if (!id) {
    return {
      ok: false,
      code: "INVALID_TRAIN",
      message: "A train id is required",
    };
  }

  const existing = await trainCollection.findOne({ _id: id });
  if (!existing) {
    return {
      ok: false,
      code: "TRAIN_NOT_FOUND",
      message: "Train not found",
    };
  }

  await trainCollection.deleteOne({ _id: id });
  return { ok: true, data: { _id: id } };
};

export default {
  loadAllTrains,
  createTrain,
  updateTrain,
  deleteTrain,
};
