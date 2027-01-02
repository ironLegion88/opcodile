# fails: 8 rows of 16
.text
sum:
    move  $v0, $zero
    sll   $t0, $a2, 2         # the bytes of a row
column:
    move  $t1, $a0            # the first word of the column
    move  $t2, $a1
down:
    lw    $t3, 0($t1)
    addiu $t2, $t2, -1
    addu  $t1, $t1, $t0       # the word below
    addu  $v0, $v0, $t3
    bgtz  $t2, down
    addiu $a2, $a2, -1
    addiu $a0, $a0, 4         # the next column
    bgtz  $a2, column
    jr    $ra
