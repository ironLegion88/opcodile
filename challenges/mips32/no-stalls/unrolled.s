.text
sum:
    move  $v0, $zero
    andi  $t2, $a1, 1
    beq   $t2, $zero, pairs
    lw    $v0, 0($a0)
    addiu $a0, $a0, 4
    addiu $a1, $a1, -1
pairs:
    blez  $a1, done
next:
    lw    $t0, 0($a0)
    lw    $t1, 4($a0)
    addiu $a1, $a1, -2
    addu  $v0, $v0, $t0
    addiu $a0, $a0, 8
    addu  $v0, $v0, $t1
    bgtz  $a1, next
done:
    jr    $ra
