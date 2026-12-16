import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { ScenarioNeed } from '@edanalytics/models';
import { DomainCatalog } from './cert-domain-catalog.entity';

@Entity({ schema: 'cert', name: 'scenario_catalog' })
export class ScenarioCatalog {
  @PrimaryGeneratedColumn()
  scenarioId: number;

  @ManyToOne(() => DomainCatalog, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'domainId' })
  domain: DomainCatalog;

  @Column()
  domainId: number;

  @Column({ type: 'varchar', length: 255 })
  name: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  displayName: string | null;

  @Column()
  displayOrder: number;

  @Column({ default: true })
  isEnabled: boolean;

  @Column({ default: false })
  isOptional: boolean;

  @Column({ type: 'varchar', length: 100, nullable: true })
  pathGroup: string | null;

  @Column({ type: 'int', nullable: true })
  pathChoice: number | null;

  @Column({ type: 'simple-json', nullable: true })
  needs: ScenarioNeed[] | null;

  @Column({ type: 'simple-json', nullable: true })
  provides: string[] | null;
}
