import { SQL, sql } from "drizzle-orm";

export enum WilksCategory {
  MALE = "MALE",
  FEMALE = "FEMALE",
}

// Classic Wilks coefficients from the IPF evaluation and OpenPowerlifting weight bounds.
export function wilksCoefficient(category: SQL, bodyWeight: SQL): SQL {
  const maleWeight = sql`LEAST(201.9, GREATEST(40.0, ${bodyWeight}))`;
  const femaleWeight = sql`LEAST(154.53, GREATEST(26.51, ${bodyWeight}))`;

  return sql`
    CASE
      WHEN ${bodyWeight} IS NULL THEN NULL
      WHEN ${category} = ${WilksCategory.MALE} THEN 500 / (
        -216.0475144 + ${maleWeight} * (16.2606339 + ${maleWeight} * (
          -0.002388645 + ${maleWeight} * (-0.00113732 + ${maleWeight} * (
            0.00000701863 - ${maleWeight} * 0.00000001291
          ))
        ))
      )
      WHEN ${category} = ${WilksCategory.FEMALE} THEN 500 / (
        594.31747775582 + ${femaleWeight} * (-27.23842536447 + ${femaleWeight} * (
          0.82112226871 + ${femaleWeight} * (-0.00930733913 + ${femaleWeight} * (
            0.00004731582 - ${femaleWeight} * 0.00000009054
          ))
        ))
      )
    END
  `;
}
