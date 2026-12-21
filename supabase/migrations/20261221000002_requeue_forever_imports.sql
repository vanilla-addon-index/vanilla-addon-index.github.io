-- Forever client ports rejected before the Forever collection existed go back to the
-- review queue as Forever entries. Each one declares Interface 16001 in its .toc file or
-- names the Forever client in its description. Only those still rejected are moved, so
-- the statement is safe to run on a database that has none of them (such as a local one).
-- The owner rejected them; this migration acts for the owner, who asked for the move.
alter table public.import_queue disable trigger protect_owner_import_rejection;
update public.import_queue
set status = 'pending', entry_type = 'forever', decided_by = null, decided_at = null, rejected_by_owner = false
where status = 'rejected' and url in (
 'https://octowow.st/git/praxis/Cursive',
 'https://octowow.st/git/praxis/LockPort',
 'https://octowow.st/git/praxis/Necrosis',
 'https://octowow.st/git/praxis/TWThreat',
 'https://octowow.st/git/praxis/pfQuest',
 'https://octowow.st/git/praxis/pfQuest-turtle',
 'https://octowow.st/git/praxis/pfQuest-loader',
 'https://octowow.st/git/praxis/AutoMarker',
 'https://octowow.st/git/praxis/OG-RaidHelper',
 'https://octowow.st/git/praxis/RollFor',
 'https://octowow.st/git/praxis/AtlasLootClassic-Forever',
 'https://octowow.st/git/praxis/Auctionator',
 'https://octowow.st/git/praxis/Bartender4',
 'https://octowow.st/git/praxis/BasicMinimap',
 'https://octowow.st/git/praxis/BetterBags',
 'https://octowow.st/git/praxis/Decursive',
 'https://octowow.st/git/praxis/Details',
 'https://octowow.st/git/praxis/GatherMate2',
 'https://octowow.st/git/praxis/Glass',
 'https://octowow.st/git/praxis/HideQuestTracker',
 'https://octowow.st/git/praxis/Leatrix_Maps',
 'https://octowow.st/git/praxis/Leatrix_Plus',
 'https://octowow.st/git/praxis/Masque',
 'https://octowow.st/git/praxis/Masque_Caith',
 'https://octowow.st/git/praxis/Masque_Cirque',
 'https://octowow.st/git/praxis/Masque_Serenity',
 'https://octowow.st/git/praxis/OctoWoW-Addon-Kits',
 'https://octowow.st/git/praxis/RuneTorch',
 'https://octowow.st/git/praxis/ShadowedUnitFrames-Redux',
 'https://octowow.st/git/praxis/SharedMedia',
 'https://octowow.st/git/praxis/TinyTooltip-Forever',
 'https://octowow.st/git/Microchip/Microchip-chat-forever',
 'https://octowow.st/git/eineath/Polestar-Octo',
 'https://octowow.st/git/vibraloop/Postie-Forever',
 'https://octowow.st/git/Microchip/pfUI',
 'https://octowow.st/git/Microchip/Cursive',
 'https://octowow.st/git/praxis/Atlas-CFM',
 'https://octowow.st/git/Microchip/AtlasLootClassic-Forever',
 'https://octowow.st/git/Microchip/auxForever',
 'https://octowow.st/git/Microchip/WIM-Forever',
 'https://octowow.st/git/Tinman/OctoFSpecProfilesFix',
 'https://octowow.st/git/Tinman/OctoFStanceSwap',
 'https://octowow.st/git/Tinman/OctoFThreat',
 'https://octowow.st/git/Tinman/OctoFThreatColors',
 'https://octowow.st/git/Tinman/OctoFQuackOff',
 'https://octowow.st/git/Tinman/OctoFSimpleSwing'
);
alter table public.import_queue enable trigger protect_owner_import_rejection;
