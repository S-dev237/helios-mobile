export type Severity = 'critical' | 'warning' | 'info';

/** Faults the tracker reports itself, in its frame's status word. */
export type FaultCode =
  | 'servo_overcurrent'
  | 'clock_unreliable'
  | 'correction_saturated'
  | 'homing_drift'
  | 'homing_failed'
  | 'peripheral_missing'
  | 'battery_low'
  | 'motion_voltage_drop'
  | 'battery_regulated'
  | 'correction_suspended'
  | 'ldr_inconsistent'
  | 'panel_overheat'
  | 'gps_missing'
  | 'sd_failure';

/** Anomalies only an analysis of several frames or days can see. */
export type AnalysisCode = 'low_production' | 'tracker_consumption' | 'mobile_ratio_declining' | 'silent';

export type RuleCode = FaultCode | AnalysisCode;

export interface Rule {
  severity: Severity;
  title: string;
  /** What was observed. */
  condition: string;
  /** What the tracker does about it by itself. */
  reaction: string;
  /** What the person can do. */
  advice: string;
}

/** The anomalies of the cahier des charges v2 (tables 2.3 and 10.6), in the words shown to the user. */
export const RULES: Record<RuleCode, Rule> = {
  silent: {
    severity: 'critical',
    title: 'Système muet',
    condition: 'Aucune trame reçue depuis plus de trois périodes d’émission.',
    reaction: 'Le suivi continue seul : les mesures restent sur la carte microSD jusqu’au retour de la liaison.',
    advice: 'Vérifiez l’alimentation du suiveur, puis la passerelle LoRaWAN et sa connexion Internet.',
  },
  servo_overcurrent: {
    severity: 'critical',
    title: 'Servomoteur en surintensité',
    condition: 'Courant du servomoteur au-dessus du seuil pendant plus de 2 secondes.',
    reaction: 'Mouvement arrêté, panneau en position de sécurité.',
    advice: 'Cherchez un obstacle ou un frottement sur l’axe d’azimut avant de relancer le suivi.',
  },
  battery_low: {
    severity: 'critical',
    title: 'Batterie mobile faible',
    condition: 'Tension de la batterie de la chaîne mobile sous le seuil de réserve.',
    reaction: 'Mouvements arrêtés, panneau en position de sécurité.',
    advice: 'Contrôlez la charge de la batterie, le régulateur et les connexions du panneau mobile.',
  },
  clock_unreliable: {
    severity: 'critical',
    title: 'Horloge non fiable',
    condition: 'Horodatage incohérent, ou écart de plus de 5 minutes avec le serveur.',
    reaction: 'Resynchronisation sur le GPS si possible, sinon arrêt du suivi et position de repos.',
    advice: 'Envoyez une remise à l’heure depuis Commandes. Si le défaut revient, changez la pile du DS3231.',
  },
  homing_failed: {
    severity: 'critical',
    title: 'Prise d’origine impossible',
    condition: 'Fin de course de l’inclinaison non atteinte dans la course maximale.',
    reaction: 'Axe d’inclinaison arrêté.',
    advice: 'Inspectez la tige filetée, son accouplement et le fin de course bas.',
  },
  panel_overheat: {
    severity: 'warning',
    title: 'Panneau trop chaud',
    condition: 'Température d’un panneau au-dessus du seuil.',
    reaction: 'Signalement ; mise en sécurité si le seuil critique est atteint.',
    advice: 'Dégagez le dos des panneaux pour que l’air y circule.',
  },
  correction_saturated: {
    severity: 'warning',
    title: 'Correction en butée',
    condition: 'La correction atteint sa limite de ±5° à chaque cycle.',
    reaction: 'Suivi astronomique seul, zone morte élargie.',
    advice: 'Vérifiez l’orientation du nord et l’horizontalité du support.',
  },
  homing_drift: {
    severity: 'warning',
    title: 'Pas perdus sur l’inclinaison',
    condition: 'Écart de plus de 1° constaté à la prise d’origine.',
    reaction: 'Prise d’origine supplémentaire, puis position de sécurité si l’écart persiste.',
    advice: 'Contrôlez le serrage de l’accouplement et la lubrification de la tige filetée.',
  },
  peripheral_missing: {
    severity: 'warning',
    title: 'Périphérique absent',
    condition: 'Un périphérique I2C ne répond plus depuis deux cycles.',
    reaction: 'Défaut journalisé, suivi poursuivi avec les capteurs restants.',
    advice: 'Vérifiez le câblage du bus I2C : INA219, DS3231, BME280, ADS1115.',
  },
  motion_voltage_drop: {
    severity: 'warning',
    title: 'Chute de tension en mouvement',
    condition: 'Chute de plus de 0,5 V pendant un déplacement.',
    reaction: 'Mouvement reporté.',
    advice: 'Contrôlez les connexions de puissance et l’état de la batterie.',
  },
  ldr_inconsistent: {
    severity: 'warning',
    title: 'Mesures LDR incohérentes',
    condition: 'Écart anormal entre les photorésistances, ou valeur hors plage.',
    reaction: 'Repli sur la consigne astronomique seule.',
    advice: 'Nettoyez les LDR et vérifiez leur branchement sur l’ADS1115.',
  },
  gps_missing: {
    severity: 'warning',
    title: 'Localisation absente',
    condition: 'Aucune position GPS valide.',
    reaction: 'Utilisation des dernières coordonnées mémorisées.',
    advice: 'Sans déplacement du suiveur, le suivi reste juste. Sinon, dégagez l’antenne GPS.',
  },
  sd_failure: {
    severity: 'warning',
    title: 'Carte microSD en défaut',
    condition: 'Erreur d’écriture sur la carte.',
    reaction: 'Suivi poursuivi ; les mesures ne sont plus conservées sur place.',
    advice: 'Remplacez la carte rapidement : une coupure de liaison ferait perdre des mesures.',
  },
  low_production: {
    severity: 'warning',
    title: 'Production anormalement basse',
    condition: 'Puissance du panneau mobile très inférieure à celle du panneau fixe.',
    reaction: 'Suivi poursuivi.',
    advice: 'Cherchez une ombre, une salissure ou un câble débranché sur le panneau mobile.',
  },
  tracker_consumption: {
    severity: 'warning',
    title: 'Suiveur trop gourmand',
    condition: 'Consommation journalière du suiveur supérieure à 10 % de l’énergie du panneau mobile.',
    reaction: 'Aucune : le bilan énergétique est à analyser.',
    advice: 'Allongez le temps de cycle, et vérifiez que la veille profonde s’active bien.',
  },
  mobile_ratio_declining: {
    severity: 'warning',
    title: 'Avantage du suivi en baisse',
    condition: 'Rapport d’énergie mobile sur fixe en baisse depuis plus de 5 jours.',
    reaction: 'Aucune.',
    advice: 'Nettoyez les deux panneaux et notez la date.',
  },
  battery_regulated: {
    severity: 'info',
    title: 'Batterie en régulation',
    condition: 'Batterie pleine : le régulateur limite le courant du panneau.',
    reaction: 'Période marquée « régulée », exclue du calcul du gain.',
    advice: 'Vérifiez que les charges nocturnes déchargent bien les deux batteries.',
  },
  correction_suspended: {
    severity: 'info',
    title: 'Correction suspendue',
    condition: 'Puissance trop faible ou instable pour corriger l’orientation.',
    reaction: 'Consigne astronomique seule jusqu’au retour de mesures exploitables.',
    advice: 'Rien à faire : c’est normal par temps couvert.',
  },
};

/** The rule of a code; a server newer than the app may send one it does not know. */
export function ruleOf(code: string): Rule {
  return (
    RULES[code as RuleCode] ?? {
      severity: 'warning',
      title: 'Anomalie signalée',
      condition: `Le serveur a signalé une anomalie que cette version ne connaît pas (${code}).`,
      reaction: 'Non précisée.',
      advice: 'Mettez l’application à jour.',
    }
  );
}
